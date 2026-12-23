// @vitest-environment jsdom

/** Две страницы и настоящий public/film-worker.js между ними. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import script from "../../public/film-worker.js?raw";
import {
  hasKeptFilm,
  keepFilmOnReload,
  takeKeptFilm,
  type KeptFilm,
} from "./film-return";
import { startFilmWorker } from "./film-url";

vi.mock("./film-url", () => ({ startFilmWorker: vi.fn(async () => {}) }));

type OnMessage = (event: {
  data: unknown;
  ports: readonly MessagePort[];
  waitUntil(work: Promise<unknown>): void;
}) => void;

let stop: (() => void) | undefined;
let work: Promise<unknown> | undefined;

/** Запустить воркер заново: всё, что он помнил, пропадает. */
function startWorker(): void {
  let onMessage: OnMessage | undefined;
  new Function("self", script)({
    addEventListener(type: string, listener: OnMessage) {
      if (type === "message") onMessage = listener;
    },
  });
  vi.stubGlobal("navigator", {
    serviceWorker: {
      controller: {
        postMessage: (data: unknown, ports: MessagePort[] = []) =>
          onMessage!({ data, ports, waitUntil: (next) => (work = next) }),
      },
    },
  });
}

/** Браузер передаёт File ссылкой, а node и jsdom так не умеют. */
class LocalChannel {
  port1 = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    close: () => undefined,
  };
  port2 = {
    postMessage: (data: unknown) =>
      queueMicrotask(() => this.port1.onmessage?.({ data })),
  };
}

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("MessageChannel", LocalChannel);
  startWorker();
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
});

const film = (readable = true): KeptFilm => {
  const file = new File(["фильм"], "film.mkv");
  file.slice = () =>
    ({
      arrayBuffer: () =>
        readable ? Promise.resolve(new ArrayBuffer(1)) : Promise.reject(),
    }) as unknown as Blob;
  return { kind: "local", file, fixed: null };
};

function closePage(current: KeptFilm | null): void {
  stop = keepFilmOnReload(() => current);
  dispatchEvent(new Event("pagehide"));
}

it("новая страница получает фильм старой, и только один раз", async () => {
  const chosen = film();
  closePage(chosen);
  expect(hasKeptFilm()).toBe(true);
  expect(await takeKeptFilm()).toBe(chosen);
  expect(hasKeptFilm()).toBe(false);
  expect(await takeKeptFilm()).toBeNull();
});

it("демо читать не нужно, а файл с отключённого диска не возвращаем", async () => {
  closePage({ kind: "demo" });
  expect(await takeKeptFilm()).toEqual({ kind: "demo" });
  stop?.();
  closePage(film(false));
  expect(await takeKeptFilm()).toBeNull();
});

it("фильм не выбран — отдавать нечего", () => {
  closePage(null);
  expect(hasKeptFilm()).toBe(false);
});

it("воркер всё забыл или не запустился — файл выберут заново", async () => {
  closePage(film());
  startWorker();
  expect(await takeKeptFilm()).toBeNull();

  closePage(film());
  vi.mocked(startFilmWorker).mockRejectedValue(new Error("приватное окно"));
  expect(await takeKeptFilm()).toBeNull();
});

it("через 30 секунд воркер забывает фильм, чтобы не держать память", async () => {
  vi.useFakeTimers();
  vi.mocked(startFilmWorker).mockResolvedValue();
  closePage(film());
  await vi.advanceTimersByTimeAsync(30_000);
  await work;
  const taken = takeKeptFilm();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await taken).toBeNull();
});
