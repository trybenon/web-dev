/**
 * «Исправить звук»: запускает воркер и отдаёт файл, который играет со звуком.
 * Здесь прогресс, отмена и понятные ошибки. Способов два:
 *
 * - link, склейка: на диск не пишем ничего, видео остаётся в исходном файле.
 *   Сначала проверяем на пробнике из трёх секунд, что браузер её играет.
 * - copy: копия фильма в хранилище браузера, размером с сам фильм.
 *
 * Сами с одного способа на другой не переходим: копия занимает гигабайты,
 * и решает о ней человек. Склейка не вышла — ошибка needs-copy.
 */
import { reserveCopy, type FixedCopy } from "./fixed-copies";
import type { LinkedParts, LinkRequest } from "./link-audio";
import { probePlayback, type PlaybackProbe } from "./probe-playback";
import type { AudioTrackInfo, FileInfo, Verdict } from "./verdict";

export type FixMethod = "link" | "copy";

export type AudioFixErrorCode =
  | "needs-copy"
  | "no-space"
  | "no-storage"
  | "unsupported"
  | "read-failed"
  | "failed";

export interface CopyRequest {
  mode: "copy";
  source: File;
  trackNumber: number;
  folder: string;
  name: string;
}

/** Страница → воркер: одно задание на один воркер. */
export type AudioFixRequest = CopyRequest | ({ mode: "link" } & LinkRequest);

/** Воркер → страница. */
export type AudioFixEvent =
  | { type: "progress"; value: number }
  | { type: "done" }
  | ({ type: "linked" } & LinkedParts)
  | { type: "error"; code: AudioFixErrorCode };

const ERROR_TEXT: Record<AudioFixErrorCode, string> = {
  "needs-copy": "Без копии исправить не получилось.",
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

/**
 * С чего начинать. Firefox читает склейку только подряд: большой фильм в ней
 * не перематывается, а сама проба съедает гигабайты памяти. Поэтому там сразу
 * предлагаем копию.
 */
export function firstFixMethod(): FixMethod {
  return navigator.userAgent.includes("Firefox") ? "copy" : "link";
}

export interface AudioFixOptions {
  method: FixMethod;
  trackNumber: number;
  signal: AbortSignal;
  /** Доля готового, от 0 до 1. */
  onProgress(value: number): void;
}

/** Отвечает частями склейки, а после обычной копии — null: она на диске. */
function runWorker(
  request: AudioFixRequest,
  { signal, onProgress }: AudioFixOptions,
): Promise<LinkedParts | null> {
  const worker = new Worker(new URL("./audio-fix.worker.ts", import.meta.url), {
    type: "module",
    name: "audio-fix",
  });

  return new Promise<LinkedParts | null>((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason as Error), {
      once: true,
    });
    worker.onmessage = ({ data }: MessageEvent<AudioFixEvent>) => {
      if (data.type === "progress") onProgress(data.value);
      else if (data.type === "done") resolve(null);
      else if (data.type === "linked") resolve(data);
      else reject(new AudioFixError(data.code));
    };
    // воркер не загрузился (например, вышла новая версия сайта) или упал
    worker.onerror = () => reject(new AudioFixError("failed"));
    worker.postMessage(request);
  }).finally(() => worker.terminate());
}

export interface FixedAudio {
  file: Blob;
  remove(): Promise<void>;
}

const SAMPLE_SECONDS = 3;
/** Пробник сыграл. Нет звука в первые секунды — не беда, так бывает. */
const SAMPLE_PLAYED: ReadonlySet<PlaybackProbe> = new Set([
  "audio-detected",
  "no-audio-signal",
  "browser-does-not-report",
]);

async function link(
  source: File,
  options: AudioFixOptions,
  sampleSeconds?: number,
): Promise<Blob> {
  const { trackNumber } = options;
  const parts = await runWorker(
    { mode: "link", source, trackNumber, sampleSeconds },
    options,
  );
  if (!parts) throw new AudioFixError("failed");
  // исходный файл здесь — ссылка, браузер его не копирует
  return new Blob([...parts.head, source, ...parts.tail], {
    type: "video/mp4",
  });
}

/** Склейка. Не вышла, а копия может помочь — ошибка needs-copy. */
async function linkedFile(
  source: File,
  options: AudioFixOptions,
): Promise<FixedAudio> {
  let sampled = false;
  try {
    const silent = { ...options, onProgress: () => undefined };
    const sample = await link(source, silent, SAMPLE_SECONDS);
    const probe = await probePlayback(sample);
    options.signal.throwIfAborted();
    if (!SAMPLE_PLAYED.has(probe)) {
      console.warn("Браузер не сыграл склейку:", probe);
      throw new AudioFixError("needs-copy");
    }
    sampled = true;
    return {
      file: await link(source, options),
      remove: async () => undefined,
    };
  } catch (error) {
    if (!(error instanceof AudioFixError)) throw error;
    // файл не читается — копия тоже не поможет. А если звук сломался уже
    // после удачного пробника, на копии он сломается там же
    const hopeless = error.code === "read-failed";
    if (hopeless || (sampled && error.code !== "unsupported")) throw error;
    throw new AudioFixError("needs-copy");
  }
}

/** Копия фильма. При отмене и любой ошибке недописанный файл удаляется. */
async function copiedFile(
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
    await runWorker(
      { mode: "copy", source, trackNumber, folder, name },
      options,
    );
    const file = await copy.file();
    options.signal.throwIfAborted();
    return { file, remove: () => copy.remove() };
  } catch (error) {
    await copy.remove();
    throw error;
  }
}

/** Файл с исправленным звуком. Отмена бросает signal.reason. */
export function fixAudio(
  source: File,
  options: AudioFixOptions,
): Promise<FixedAudio> {
  return options.method === "link"
    ? linkedFile(source, options)
    : copiedFile(source, options);
}
