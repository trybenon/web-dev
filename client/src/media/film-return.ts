/**
 * Выбранный фильм переживает перезагрузку страницы. Закрываясь, страница
 * отдаёт его Service Worker (public/film-worker.js), новая страница забирает.
 * Передаются ссылки на файлы, поэтому размер фильма не важен, а исправленный
 * звук не нужно готовить заново.
 *
 * Не вышло (воркер не запустился, прошло 30 секунд) — человек выберет файл сам.
 */
import type { LinkedFilm } from "./film-parts";
import { startFilmWorker } from "./film-url";

export type KeptFilm =
  | { kind: "demo" }
  /** fixed — склейка с исправленным звуком, если её успели сделать. */
  | { kind: "local"; file: File; fixed: LinkedFilm | null };

/** Номер фильма у воркера. У каждой вкладки свой. */
const KEY = "kept-film";
const TAKE_ATTEMPTS = 4;
const TAKE_TIMEOUT_MS = 1_000;

/** Отдавать фильм, когда страница закрывается. Возвращает отписку. */
export function keepFilmOnReload(current: () => KeptFilm | null): () => void {
  // воркер нужен заранее: из закрывающейся страницы его уже не запустить
  void startFilmWorker().catch(() => undefined);

  const keep = () => {
    const film = current();
    const worker = navigator.serviceWorker?.controller;
    if (!film || !worker) return;
    const id = crypto.randomUUID();
    worker.postMessage({ type: "film-keep", id, film });
    sessionStorage.setItem(KEY, id);
  };
  addEventListener("pagehide", keep);
  return () => removeEventListener("pagehide", keep);
}

function within<T>(promise: Promise<T>): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), TAKE_TIMEOUT_MS),
    ),
  ]);
}

function ask(id: string): Promise<KeptFilm | null> {
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise<KeptFilm | null>((resolve) => {
    port1.onmessage = ({ data }: MessageEvent<KeptFilm | null>) =>
      resolve(data);
  });
  navigator.serviceWorker.controller?.postMessage({ type: "film-take", id }, [
    port2,
  ]);
  return within(answer).finally(() => port1.close());
}

/** Файл пришёл, но читается ли он: диск могли отключить. */
async function readable(film: KeptFilm): Promise<boolean> {
  if (film.kind === "demo") return true;
  const byte = film.file.slice(0, 1).arrayBuffer();
  return (await within(byte.catch(() => null))) !== null;
}

/** Был ли фильм выбран до перезагрузки. */
export function hasKeptFilm(): boolean {
  return sessionStorage.getItem(KEY) !== null;
}

/** Забрать фильм прошлой страницы. null — выбирать заново. */
export async function takeKeptFilm(): Promise<KeptFilm | null> {
  const id = sessionStorage.getItem(KEY);
  sessionStorage.removeItem(KEY);
  if (!id) return null;
  try {
    await startFilmWorker();
    // сообщение старой страницы могло ещё не дойти до воркера
    for (let attempt = 0; attempt < TAKE_ATTEMPTS; attempt++) {
      const film = await ask(id);
      if (film) return (await readable(film)) ? film : null;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  } catch {
    // без воркера фильм взять неоткуда
  }
  return null;
}
