/**
 * Новый звук без копии видео. Работает внутри audio-fix.worker.ts.
 *
 * Делаем маленький MP4: звук в Opus и видеодорожка, где вместо каждого кадра
 * пустышка в один байт. Времена кадров при этом расставляет Mediabunny.
 * Потом linkVideo направляет адреса пустышек на настоящие кадры в исходном
 * файле, и видео переписывать не нужно.
 */
import {
  ALL_FORMATS,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  canEncodeAudio,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  IsobmffInputFormat,
  MatroskaInputFormat,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  type InputFormat,
} from "mediabunny";
import { UnknownLayout, type FramePlace } from "./frame-place";
import { linkVideo } from "./linked-mp4";
import { mkvFrames } from "./mkv-frames";
import { mp4Frames } from "./mp4-frames";

const OPUS = { numberOfChannels: 2, sampleRate: 48_000 } as const;

export interface LinkRequest {
  source: File;
  trackNumber: number;
  /**
   * Сделать пробник из первых секунд. Его кадры лежат ПОСЛЕ исходного
   * файла: так видно, умеет ли браузер читать склейку с дальнего места.
   */
  sampleSeconds?: number;
}

/** Склейка целиком: new Blob([...head, исходный файл, ...tail]). */
export interface LinkedParts {
  head: Uint8Array<ArrayBuffer>[];
  tail: Uint8Array<ArrayBuffer>[];
}

/** Каждый формат записывает места кадров по-своему. */
function frameReader(format: InputFormat) {
  if (format instanceof MatroskaInputFormat) return mkvFrames;
  if (format instanceof IsobmffInputFormat) return mp4Frames;
  throw new UnknownLayout("Места кадров умеем находить только в MKV и MP4");
}

export async function linkAudio(
  { source, trackNumber, sampleSeconds }: LinkRequest,
  onProgress: (value: number) => void,
): Promise<LinkedParts> {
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
    const decoderConfig = await video?.getDecoderConfig();
    if (
      !video ||
      !audio ||
      !videoCodec ||
      !decoderConfig ||
      !format.getSupportedVideoCodecs().includes(videoCodec) ||
      // без описания кадры H.264 лежат в другом виде, MP4 их не примет
      (["avc", "hevc"].includes(videoCodec) && !decoderConfig.description) ||
      !(await audio.canDecode()) ||
      !(await canEncodeAudio("opus", OPUS))
    ) {
      throw new UnknownLayout("Такие дорожки в склейку не положить");
    }

    const target = new BufferTarget();
    const output = new Output({ format, target });
    const videoSource = new EncodedVideoPacketSource(videoCodec);
    const audioSource = new AudioSampleSource({
      codec: "opus",
      quality: QUALITY_HIGH,
      transform: OPUS,
    });
    output.addVideoTrack(videoSource, { rotation: await video.getRotation() });
    output.addAudioTrack(audioSource);
    await output.start();

    const duration = await input.computeDuration([video]);
    const places = readFrames(source, video.id);
    const samples = new AudioSampleSink(audio).samples();
    const frames: FramePlace[] = [];
    const tail: Uint8Array<ArrayBuffer>[] = [];
    let tailEnd = source.size;
    let reported = 0;

    // два потока, упорядоченные по времени, сливаем в один
    let sample = await samples.next();
    const addAudioUntil = async (seconds: number) => {
      while (!sample.done && sample.value.timestamp < seconds) {
        await audioSource.add(sample.value);
        sample.value.close();
        sample = await samples.next();
      }
    };

    const packets = new EncodedPacketSink(video).packets(undefined, undefined, {
      metadataOnly: sampleSeconds === undefined,
    });
    // секунда, на которой заканчиваем. У пробника считаем её от первого кадра:
    // у обрезанных фильмов видео начинается не с нуля
    let end = Infinity;
    for await (const packet of packets) {
      if (sampleSeconds !== undefined && end === Infinity) {
        end = packet.timestamp + sampleSeconds;
      }
      if (packet.timestamp > end) break;
      await addAudioUntil(packet.timestamp);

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
      await videoSource.add(
        new EncodedPacket(
          new Uint8Array(1),
          packet.type,
          packet.timestamp,
          packet.duration,
        ),
        { decoderConfig },
      );

      const progress = packet.timestamp / duration;
      if (progress - reported >= 0.01) {
        reported = progress;
        onProgress(Math.min(1, progress));
      }
    }
    await addAudioUntil(end);
    await samples.return(undefined);
    videoSource.close();
    audioSource.close();
    await output.finalize();

    const mp4 = new Uint8Array(target.buffer!);
    return { head: [linkVideo(mp4, frames, tailEnd), mp4], tail };
  } finally {
    input.dispose();
  }
}
