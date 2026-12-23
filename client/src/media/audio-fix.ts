/**
 * «Исправить звук»: запускает воркер, который делает копию фильма со звуком
 * в Opus, и отдаёт готовый файл. Здесь прогресс, отмена и понятные ошибки,
 * сама переделка — в audio-fix.worker.ts.
 */
import { reserveCopy, type FixedCopy } from "./fixed-copies";
import type { PlaybackProbe } from "./probe-playback";
import type { AudioTrackInfo, FileInfo, Verdict } from "./verdict";

export type AudioFixErrorCode =
  "no-space" | "no-storage" | "unsupported" | "read-failed" | "failed";

/** Страница → воркер: одно задание на один воркер. */
export interface AudioFixRequest {
  source: File;
  trackNumber: number;
  folder: string;
  name: string;
}

/** Воркер → страница. */
export type AudioFixEvent =
  | { type: "progress"; value: number }
  | { type: "done" }
  | { type: "error"; code: AudioFixErrorCode };

const ERROR_TEXT: Record<AudioFixErrorCode, string> = {
  "no-space":
    "Не хватило места для копии фильма. Освободите место на диске и разрешите сайту хранить данные. В приватном окне места всегда мало — откройте комнату в обычном.",
  "no-storage":
    "Браузер не дал сохранить копию фильма. В приватном окне это бывает — откройте комнату в обычном.",
  unsupported: "Звук этого файла браузер исправить не может.",
  "read-failed":
    "Не удалось прочитать файл. Если его переместили или отключили диск, выберите видео заново.",
  failed: "Не удалось исправить звук. Попробуйте ещё раз.",
};

export class AudioFixError extends Error {
  readonly code: AudioFixErrorCode;

  constructor(code: AudioFixErrorCode) {
    super(ERROR_TEXT[code]);
    this.name = "AudioFixError";
    this.code = code;
  }
}

/** AC-3 и E-AC-3 читает расширение Mediabunny, FLAC — сам браузер. */
const FIXABLE_CODECS: ReadonlySet<string | null> = new Set([
  "ac3",
  "eac3",
  "flac",
]);

/** Какие дорожки предложить исправить. Пусто — предлагать нечего. */
export function fixableTracks(
  info: FileInfo | null,
  prediction: Verdict,
  probe: PlaybackProbe,
): AudioTrackInfo[] {
  if (!info) return [];
  // само видео не идёт: новый звук его не починит
  if (probe === "playback-failed" || probe === "no-picture") return [];
  const fixable = info.audio.filter((track) => FIXABLE_CODECS.has(track.codec));

  if (prediction.status === "silent") {
    // проверка на деле главнее прогноза: звук есть — чинить нечего
    return probe === "audio-detected" ? [] : fixable;
  }
  if (prediction.status === "plays") {
    // дубляж в AC-3 рядом с оригиналом в AAC: браузер молча сыграет оригинал
    const playing = prediction.track.language;
    return fixable.filter((track) => track.language !== playing);
  }
  return [];
}

export interface AudioFixOptions {
  trackNumber: number;
  signal: AbortSignal;
  /** Доля готового, от 0 до 1. */
  onProgress(value: number): void;
}

function runWorker(
  request: AudioFixRequest,
  { signal, onProgress }: AudioFixOptions,
): Promise<void> {
  const worker = new Worker(new URL("./audio-fix.worker.ts", import.meta.url), {
    type: "module",
    name: "audio-fix",
  });

  return new Promise<void>((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason as Error), {
      once: true,
    });
    worker.onmessage = ({ data }: MessageEvent<AudioFixEvent>) => {
      if (data.type === "progress") onProgress(data.value);
      else if (data.type === "done") resolve();
      else reject(new AudioFixError(data.code));
    };
    // воркер не загрузился (например, вышла новая версия сайта) или упал
    worker.onerror = () => reject(new AudioFixError("failed"));
    worker.postMessage(request);
  }).finally(() => worker.terminate());
}

export interface FixedAudio {
  file: File;
  remove(): Promise<void>;
}

/**
 * Сделать копию фильма с исправленным звуком. При отмене и любой ошибке
 * недописанный файл удаляется. Отмена бросает signal.reason.
 */
export async function fixAudio(
  source: File,
  options: AudioFixOptions,
): Promise<FixedAudio> {
  let copy: FixedCopy;
  try {
    copy = await reserveCopy();
  } catch {
    throw new AudioFixError("no-storage");
  }

  try {
    options.signal.throwIfAborted();
    const { folder, name } = copy;
    const { trackNumber } = options;
    await runWorker({ source, trackNumber, folder, name }, options);
    const file = await copy.file();
    options.signal.throwIfAborted();
    return { file, remove: () => copy.remove() };
  } catch (error) {
    await copy.remove();
    throw error;
  }
}
