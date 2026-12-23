/**
 * Воркер «Исправить звук». Умеет два способа, какой нужен — решает страница:
 * - link: новый звук и ссылка на видео в исходном файле (link-audio.ts);
 * - copy: копия фильма, видео переносится как есть. Это запасной способ,
 *   когда склейка не вышла: файл повреждён или браузер её не играет.
 *
 * Всё в одном воркере: синхронный доступ к файлу (createSyncAccessHandle)
 * есть только в воркерах, а страница при этом не подтормаживает.
 * Один воркер — одно задание. Отмена — страница останавливает воркер.
 */
import {
  ALL_FORMATS,
  BlobSource,
  canEncodeAudio,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  StreamTarget,
  type StreamTargetChunk,
} from "mediabunny";
import { registerAc3Decoder } from "@mediabunny/ac3";
import type {
  AudioFixErrorCode,
  AudioFixEvent,
  AudioFixRequest,
  CopyRequest,
} from "./audio-fix";
import { UnknownLayout } from "./frame-place";
import { linkAudio } from "./link-audio";

// в типах DOM нет ни postMessage воркера, ни синхронного доступа к файлу
const scope = self as unknown as {
  postMessage(event: AudioFixEvent, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<AudioFixRequest>) => void) | null;
};
interface SyncFile {
  write(data: Uint8Array, options: { at: number }): number;
  flush(): void;
  close(): void;
}
interface SyncFileHandle {
  createSyncAccessHandle(): Promise<SyncFile>;
}

const CHUNK_BYTES = 16 * 1024 * 1024;
const OPUS = { numberOfChannels: 2, sampleRate: 48_000 } as const;

class Unsupported extends Error {}

registerAc3Decoder();

async function openFile({ folder, name }: CopyRequest): Promise<SyncFile> {
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle(folder, { create: true });
  const handle = await directory.getFileHandle(name, { create: true });
  return (handle as unknown as SyncFileHandle).createSyncAccessHandle();
}

function writeTo(file: SyncFile): WritableStream<StreamTargetChunk> {
  return new WritableStream({
    write({ data, position }) {
      const written = file.write(data, { at: position });
      // диск кончился на середине куска: браузер не всегда бросает сам
      if (written !== data.byteLength) {
        throw new DOMException("Записано не всё", "QuotaExceededError");
      }
    },
  });
}

async function convert(request: CopyRequest, file: SyncFile) {
  const input = new Input({
    source: new BlobSource(request.source),
    formats: ALL_FORMATS,
  });
  try {
    const format = new Mp4OutputFormat({ fastStart: false });
    const video = await input.getPrimaryVideoTrack();
    const videoCodec = await video?.getCodec();
    // видео, которое нельзя перенести как есть, библиотека начала бы
    // перекодировать — на фильм ушли бы часы. Такое не берём
    if (
      !video ||
      !videoCodec ||
      !format.getSupportedVideoCodecs().includes(videoCodec) ||
      !(await canEncodeAudio("opus", OPUS))
    ) {
      throw new Unsupported();
    }

    const conversion = await Conversion.init({
      input,
      output: new Output({
        format,
        target: new StreamTarget(writeTo(file), {
          chunked: true,
          chunkSize: CHUNK_BYTES,
        }),
      }),
      showWarnings: false,
      // шкала времени остаётся как в исходнике: иначе кадры разойдутся с друзьями
      trim: { start: 0 },
      video: (track) => (track.id === video.id ? {} : { discard: true }),
      audio: (track) =>
        track.number === request.trackNumber
          ? { codec: "opus", ...OPUS, quality: QUALITY_HIGH }
          : { discard: true },
    });

    // библиотека молча выбрасывает дорожку, которую не смогла раскодировать.
    // Без этой проверки получился бы такой же немой фильм
    const used = conversion.utilizedTracks;
    if (
      !conversion.isValid ||
      !used.some((track) => track.isVideoTrack()) ||
      !used.some((track) => track.isAudioTrack())
    ) {
      throw new Unsupported();
    }

    let reported = 0;
    conversion.onProgress = (value) => {
      if (value - reported < 0.01) return;
      reported = value;
      scope.postMessage({ type: "progress", value });
    };
    await conversion.execute();
  } finally {
    input.dispose();
  }
}

function errorCode(error: unknown): AudioFixErrorCode {
  if (error instanceof Unsupported || error instanceof UnknownLayout) {
    return "unsupported";
  }
  const name = error instanceof Error ? error.name : "";
  if (name === "QuotaExceededError") return "no-space";
  if (name === "NotReadableError" || name === "NotFoundError") {
    return "read-failed";
  }
  return "failed";
}

async function copy(request: CopyRequest): Promise<AudioFixEvent> {
  let file: SyncFile;
  try {
    file = await openFile(request);
  } catch {
    return { type: "error", code: "no-storage" };
  }
  try {
    await convert(request, file);
    file.flush();
    return { type: "done" };
  } catch (error) {
    console.error("Исправление звука не удалось", error);
    return { type: "error", code: errorCode(error) };
  } finally {
    // закрываем до ответа: страница сразу откроет или удалит этот файл
    file.close();
  }
}

scope.onmessage = async ({ data: request }) => {
  if (request.mode === "copy") {
    scope.postMessage(await copy(request));
    return;
  }
  try {
    const parts = await linkAudio(request, (value) =>
      scope.postMessage({ type: "progress", value }),
    );
    // передаём буферы, а не копируем: звука на фильм больше ста мегабайт
    const { head, audio, tail } = parts;
    const buffers = [head.buffer, audio.buffer, tail.buffer];
    scope.postMessage({ type: "linked", ...parts }, buffers);
  } catch (error) {
    console.warn("Склейка не получилась", error);
    scope.postMessage({ type: "error", code: errorCode(error) });
  }
};
