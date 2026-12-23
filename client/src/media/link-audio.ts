/**
 * Фильм в новом MP4 без копии видео. Работает внутри audio-fix.worker.ts.
 *
 * Делаем маленький MP4-заготовку: вместо каждого кадра видео пустышка в один
 * байт. Времена кадров при этом расставляет Mediabunny. Потом linkFrames
 * направляет адреса пустышек на настоящие кадры в исходном файле, и видео
 * переписывать не нужно.
 *
 * Со звуком два случая. Браузер его не играет — перекодируем в Opus. Играет,
 * а мешает ему только MKV — звук, как и видео, остаётся в исходном файле.
 */
import {
  ALL_FORMATS,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  canEncodeAudio,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  IsobmffInputFormat,
  MatroskaInputFormat,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  type InputAudioTrack,
  type InputFormat,
} from "mediabunny";
import type { LinkedParts, Piece } from "./film-parts";
import { UnknownLayout, type FramePlace } from "./frame-place";
import { joinBytes, linkFrames } from "./linked-mp4";
import { mkvFrames } from "./mkv-frames";
import { mp4Frames } from "./mp4-frames";
import { spreadAudio } from "./spread-audio";

const OPUS = { numberOfChannels: 2, sampleRate: 48_000 } as const;

export interface LinkRequest {
  source: File;
  trackNumber: number;
  /** Звук браузер играет сам: оставляем его в исходном файле как есть. */
  keepAudio: boolean;
  /**
   * Плеер читает файл подряд (Firefox и Safari, film-url.ts): новый звук
   * кладём рядом с видео, а пробник делаем отдельным маленьким файлом.
   */
  sequential: boolean;
  /**
   * Сделать пробник из первых секунд. Его кадры лежат ПОСЛЕ исходного
   * файла: так видно, умеет ли браузер читать склейку с дальнего места.
   */
  sampleSeconds?: number;
}

/** Каждый формат записывает места кадров по-своему. */
function frameReader(format: InputFormat) {
  if (format instanceof MatroskaInputFormat) return mkvFrames;
  if (format instanceof IsobmffInputFormat) return mp4Frames;
  throw new UnknownLayout("Места кадров умеем находить только в MKV и MP4");
}

/** Дорожка звука: дописать до этой секунды, а в конце закрыть. */
interface Sound {
  addUntil(seconds: number): Promise<void>;
  close(): Promise<void>;
}

/** Новый звук: раскодировать и сжать в Opus. */
async function recode(track: InputAudioTrack, output: Output): Promise<Sound> {
  const target = new AudioSampleSource({
    codec: "opus",
    quality: QUALITY_HIGH,
    transform: OPUS,
  });
  output.addAudioTrack(target);
  const samples = new AudioSampleSink(track).samples();
  let sample = await samples.next();
  return {
    async addUntil(seconds) {
      while (!sample.done && sample.value.timestamp < seconds) {
        await target.add(sample.value);
        sample.value.close();
        sample = await samples.next();
      }
    },
    async close() {
      await samples.return(undefined);
      target.close();
    },
  };
}

export async function linkAudio(
  request: LinkRequest,
  onProgress: (value: number) => void,
): Promise<LinkedParts> {
  const { source, trackNumber, keepAudio, sequential, sampleSeconds } = request;
  const input = new Input({
    source: new BlobSource(source),
    formats: ALL_FORMATS,
  });
  try {
    const readFrames = frameReader(await input.getFormat());
    const format = new Mp4OutputFormat({ fastStart: false });
    const video = await input.getPrimaryVideoTrack();
    const audio = (await input.getAudioTracks()).find(
      (track) => track.number === trackNumber,
    );
    const videoCodec = await video?.getCodec();
    const audioCodec = await audio?.getCodec();
    const decoderConfig = await video?.getDecoderConfig();
    if (
      !video ||
      !audio ||
      !videoCodec ||
      !audioCodec ||
      !decoderConfig ||
      !format.getSupportedVideoCodecs().includes(videoCodec) ||
      // без описания кадры H.264 лежат в другом виде, MP4 их не примет
      (["avc", "hevc"].includes(videoCodec) && !decoderConfig.description) ||
      !(keepAudio
        ? format.getSupportedAudioCodecs().includes(audioCodec)
        : (await audio.canDecode()) && (await canEncodeAudio("opus", OPUS)))
    ) {
      throw new UnknownLayout("Такие дорожки в склейку не положить");
    }

    const target = new BufferTarget();
    const output = new Output({ format, target });
    const videoSource = new EncodedVideoPacketSource(videoCodec);
    output.addVideoTrack(videoSource, { rotation: await video.getRotation() });

    /** Кадры пробника. У целого фильма пусто: кадры остаются в файле. */
    const tail: Uint8Array[] = [];
    const tailStart = sequential ? 0 : source.size;
    let tailEnd = tailStart;
    const packetOptions = { metadataOnly: sampleSeconds === undefined };

    /** Запомнить место кадра, а в заготовку положить пустышку. */
    const leaveInFilm = async (
      packet: EncodedPacket,
      places: AsyncGenerator<FramePlace, void>,
      frames: FramePlace[],
    ) => {
      const place = await places.next();
      // наш разбор и Mediabunny обязаны видеть одни и те же кадры
      if (place.done || place.value.size !== packet.byteLength) {
        throw new UnknownLayout("Кадры в файле лежат не так, как ожидали");
      }
      if (sampleSeconds === undefined) {
        frames.push(place.value);
      } else {
        frames.push({ offset: tailEnd, size: packet.byteLength });
        tail.push(new Uint8Array(packet.data));
        tailEnd += packet.byteLength;
      }
      const { type, timestamp, duration } = packet;
      return new EncodedPacket(new Uint8Array(1), type, timestamp, duration);
    };

    /** Звук остаётся в фильме, как и видео. */
    const keptSound: FramePlace[] = [];
    const keep = async (track: InputAudioTrack): Promise<Sound> => {
      const audioSource = new EncodedAudioPacketSource(audioCodec);
      output.addAudioTrack(audioSource);
      const config = (await track.getDecoderConfig()) ?? undefined;
      const sink = new EncodedPacketSink(track);
      const places = readFrames(source, track.id);
      const packets = sink.packets(undefined, undefined, packetOptions);
      let packet = await packets.next();
      return {
        async addUntil(seconds) {
          while (!packet.done && packet.value.timestamp < seconds) {
            let empty = await leaveInFilm(packet.value, places, keptSound);
            if (keptSound.length === 1) {
              // по первому кадру Dolby библиотека заполняет оглавление
              const first = await sink.getFirstPacket();
              empty = empty.clone({ data: new Uint8Array(first!.data) });
            }
            await audioSource.add(empty, { decoderConfig: config });
            packet = await packets.next();
          }
        },
        async close() {
          await packets.return(undefined);
          audioSource.close();
        },
      };
    };

    const sound = await (keepAudio ? keep(audio) : recode(audio, output));
    await output.start();

    const duration = await input.computeDuration([video]);
    const places = readFrames(source, video.id);
    const frames: FramePlace[] = [];
    let reported = 0;

    // секунда, на которой заканчиваем. У пробника считаем её от первого кадра:
    // у обрезанных фильмов видео начинается не с нуля
    let end = Infinity;
    const sink = new EncodedPacketSink(video);
    for await (const packet of sink.packets(
      undefined,
      undefined,
      packetOptions,
    )) {
      if (sampleSeconds !== undefined && end === Infinity) {
        end = packet.timestamp + sampleSeconds;
      }
      if (packet.timestamp > end) break;
      await sound.addUntil(packet.timestamp);
      await videoSource.add(await leaveInFilm(packet, places, frames), {
        decoderConfig,
      });

      const progress = packet.timestamp / duration;
      if (progress - reported >= 0.01) {
        reported = progress;
        onProgress(Math.min(1, progress));
      }
    }
    await sound.addUntil(end);
    await sound.close();
    videoSource.close();
    await output.finalize();

    const mp4 = new Uint8Array(target.buffer!);
    const isSample = sampleSeconds !== undefined;
    const filmBytes = isSample && sequential ? 0 : source.size;
    const head = linkFrames(
      mp4,
      { video: frames, audio: keepAudio ? keptSound : undefined },
      filmBytes + tailEnd - tailStart,
    );
    const pieces: Piece[] = [
      ["head", 0, head.length],
      ["audio", 0, mp4.length],
      ["film", 0, filmBytes],
      ["tail", 0, tailEnd - tailStart],
    ];
    const linked = { head, audio: mp4, tail: joinBytes(tail), pieces };
    return sequential && !isSample && !keepAudio
      ? spreadAudio(linked, source.size)
      : linked;
  } finally {
    input.dispose();
  }
}
