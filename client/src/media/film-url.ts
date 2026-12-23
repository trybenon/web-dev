/**
 * Адрес склейки для Firefox и Safari. Плеер ходит по нему как на сервер,
 * а отвечает Service Worker (public/film-worker.js): просит у страницы нужные
 * байты, и страница читает их из фильма.
 */
import { FilmReader, type LinkedFilm } from "./film-parts";

const SCRIPT = "/film-worker.js";
const START_TIMEOUT_MS = 10_000;
/** Firefox усыпляет воркер через 30 секунд без дела: напоминаем о себе чаще. */
const KEEP_AWAKE_MS = 10_000;

const films = new Map<string, FilmReader>();

interface ReadRequest {
  type: "film-read";
  id: string;
  start: number;
  end: number;
}

async function answer(event: MessageEvent<ReadRequest>): Promise<void> {
  if (event.data?.type !== "film-read") return;
  const port = event.ports[0]!;
  const { id, start, end } = event.data;
  const film = films.get(id);
  try {
    if (!film) throw new Error("Фильм уже закрыт");
    const from = Math.min(start, film.size);
    const bytes = await film.read(
      from,
      Math.min(Math.max(end, from), film.size),
    );
    // отдаём буфер, а не копию
    port.postMessage({ bytes, size: film.size }, [bytes]);
  } catch {
    // файл переместили или отключили диск: плеер покажет ошибку
    port.postMessage(null);
  }
}

const isOurs = () =>
  navigator.serviceWorker.controller?.scriptURL.endsWith(SCRIPT) ?? false;

/**
 * Запустить воркер и дождаться, пока он возьмёт страницу. Бросает, если
 * нельзя: старый браузер, приватное окно Firefox.
 */
export async function startFilmWorker(): Promise<void> {
  const container = navigator.serviceWorker;
  if (!container) throw new Error("Service Worker не поддерживается");
  // тот же обработчик второй раз не добавится
  container.addEventListener("message", answer);
  container.startMessages();
  await container.register(SCRIPT);
  if (isOurs()) return;

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Service Worker не запустился")),
      START_TIMEOUT_MS,
    );
    const check = () => {
      if (!isOurs()) return;
      clearTimeout(timeout);
      container.removeEventListener("controllerchange", check);
      resolve();
    };
    container.addEventListener("controllerchange", check);
    void container.ready.then(({ active }) => {
      active?.postMessage("claim");
      check();
    });
  });
}

/** Адрес для <video>. Когда фильм больше не нужен, вызвать close. */
export function openFilm(film: LinkedFilm): { url: string; close(): void } {
  const id = crypto.randomUUID();
  films.set(id, new FilmReader(film));
  const awake = setInterval(
    () => navigator.serviceWorker.controller?.postMessage("awake"),
    KEEP_AWAKE_MS,
  );
  return {
    url: `/film/${id}.mp4`,
    close() {
      clearInterval(awake);
      films.delete(id);
    },
  };
}
