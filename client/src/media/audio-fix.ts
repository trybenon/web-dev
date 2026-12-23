/**
 * «Исправить звук»: запускает воркер и отдаёт файл, который играет со звуком.
 * Здесь прогресс, отмена и понятные ошибки. Способов два:
 *
 * - link, склейка: на диск не пишем ничего, видео остаётся в исходном файле.
 *   Сначала проверяем на пробнике из трёх секунд, что браузер её играет.
 *   Chrome и Edge получают её как Blob, остальные — через Service Worker:
 *   перематывать Blob из кусков они не умеют;
 * - copy: копия фильма в хранилище браузера, размером с сам фильм.
 *
 * Сами с одного способа на другой не переходим: копия занимает гигабайты,
 * и решает о ней человек. Склейка не вышла — ошибка needs-copy.
 */
import { reserveCopy, type FixedCopy } from "./fixed-copies";
import {
  joinFilm,
  linkedFilm,
  type LinkedFilm,
  type LinkedParts,
} from "./film-parts";
import { openFilm, startFilmWorker } from "./film-url";
import type { LinkRequest } from "./link-audio";
import { probePlayback, type PlaybackProbe } from "./probe-playback";
import { detectBrowser } from "./verdict";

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
  unsupported: "Этот файл браузер исправить не может.",
  "read-failed":
    "Не удалось прочитать файл. Если его переместили или отключили диск, выберите видео заново.",
  failed: "Исправить не получилось. Попробуйте ещё раз.",
};

export class AudioFixError extends Error {
  readonly code: AudioFixErrorCode;

  constructor(code: AudioFixErrorCode) {
    super(ERROR_TEXT[code]);
    this.name = "AudioFixError";
    this.code = code;
  }
}

export interface AudioFixOptions {
  method: FixMethod;
  trackNumber: number;
  /** Звук браузер играет сам: перекодировать не нужно. */
  keepAudio: boolean;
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
  /** Адрес для <video>. */
  url: string;
  /** Плеер ушёл с этого адреса: убрать всё, что за ним стоит. */
  remove(): Promise<void>;
  /** Сама склейка: после F5 её откроет новая страница. У копии её нет. */
  film?: LinkedFilm;
}

function openBlob(blob: Blob, remove = async () => {}): FixedAudio {
  const url = URL.createObjectURL(blob);
  return {
    url,
    async remove() {
      URL.revokeObjectURL(url);
      await remove();
    },
  };
}

/** Адрес готовой склейки: новой или вернувшейся после перезагрузки. */
export async function openLinkedFilm(film: LinkedFilm): Promise<FixedAudio> {
  if (seeksInBlob()) return { ...openBlob(joinFilm(film)), film };
  await startFilmWorker();
  const { url, close } = openFilm(film);
  return { url, remove: async () => close(), film };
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
  request: Pick<LinkRequest, "sequential" | "sampleSeconds">,
): Promise<LinkedFilm> {
  const { trackNumber, keepAudio } = options;
  const parts = await runWorker(
    { mode: "link", source, trackNumber, keepAudio, ...request },
    options,
  );
  if (!parts) throw new AudioFixError("failed");
  // исходный файл здесь — ссылка, браузер его не копирует
  return linkedFilm(parts, source);
}

/** Chrome и Edge перематывают Blob из кусков, остальные нет. */
function seeksInBlob(): boolean {
  const browser = detectBrowser(navigator.userAgent);
  return browser === "chrome" || browser === "edge";
}

/** Склейка. Не вышла, а копия может помочь — ошибка needs-copy. */
async function linkedVideo(
  source: File,
  options: AudioFixOptions,
): Promise<FixedAudio> {
  const sequential = !seeksInBlob();
  if (sequential) {
    try {
      await startFilmWorker();
    } catch (error) {
      console.warn("Склейка без Service Worker не играет:", error);
      throw new AudioFixError("needs-copy");
    }
    options.signal.throwIfAborted();
  }
  let sampled = false;
  try {
    const silent = { ...options, onProgress: () => undefined };
    const sample = await link(source, silent, {
      sequential,
      sampleSeconds: SAMPLE_SECONDS,
    });
    const probe = await probePlayback(joinFilm(sample));
    options.signal.throwIfAborted();
    if (!SAMPLE_PLAYED.has(probe)) {
      console.warn("Браузер не сыграл склейку:", probe);
      throw new AudioFixError("needs-copy");
    }
    sampled = true;
    return await openLinkedFilm(await link(source, options, { sequential }));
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
async function copiedVideo(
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
    return openBlob(file, () => copy.remove());
  } catch (error) {
    await copy.remove();
    throw error;
  }
}

/** Фильм с исправленным звуком. Отмена бросает signal.reason. */
export function fixAudio(
  source: File,
  options: AudioFixOptions,
): Promise<FixedAudio> {
  return options.method === "link"
    ? linkedVideo(source, options)
    : copiedVideo(source, options);
}
