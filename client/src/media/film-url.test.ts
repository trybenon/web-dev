/**
 * Обе половины вместе: настоящий public/film-worker.js и страница.
 * Браузера нет, поэтому его роль — развозить сообщения — играет тест.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import script from "../../public/film-worker.js?raw";
import type { LinkedFilm } from "./film-parts";
import { openFilm, startFilmWorker } from "./film-url";

const ORIGIN = "https://krozmo.online";
const MEGABYTE = 1024 * 1024;

type Listener = (event: never) => void;

/** Service Worker: то, что в браузере было бы self. */
function startScript(pages: { postMessage: typeof postMessage }[]) {
  const listeners = new Map<string, Listener>();
  const scope = {
    location: { origin: ORIGIN },
    skipWaiting: vi.fn(),
    addEventListener: (type: string, listener: Listener) =>
      listeners.set(type, listener),
    clients: {
      claim: vi.fn(async () => {}),
      get: vi.fn(async (id: string) => (id === "own" ? pages[0] : undefined)),
      matchAll: vi.fn(async () => pages),
    },
  };
  new Function("self", script)(scope);

  return {
    scope,
    say: (data: unknown) =>
      listeners.get("message")!({ data, waitUntil: vi.fn() } as never),
    /** Запрос плеера. undefined — воркер его пропустил на сервер. */
    async fetch(url: string, range?: string, clientId = "own") {
      let answer: Promise<Response> | undefined;
      listeners.get("fetch")!({
        clientId,
        request: new Request(new URL(url, ORIGIN), {
          headers: range ? { Range: range } : {},
        }),
        respondWith: (response: Promise<Response>) => (answer = response),
      } as never);
      return answer;
    },
  };
}

class FakeContainer extends EventTarget {
  controller: { scriptURL: string; postMessage(data: unknown): void } | null =
    null;
  active = { postMessage: vi.fn(() => this.takePage()) };
  ready = Promise.resolve({ active: this.active });
  register = vi.fn(async () => {});
  startMessages = vi.fn();

  takePage() {
    this.controller = {
      scriptURL: `${ORIGIN}/film-worker.js`,
      postMessage: vi.fn(),
    };
    this.dispatchEvent(new Event("controllerchange"));
  }
  /** Сообщение от Service Worker странице. */
  deliver = (data: unknown, ports: MessagePort[]) => {
    this.dispatchEvent(Object.assign(new Event("message"), { data, ports }));
  };
}

let container: FakeContainer;
beforeEach(() => {
  container = new FakeContainer();
  vi.stubGlobal("navigator", { serviceWorker: container });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const film = (bytes: Uint8Array<ArrayBuffer>): LinkedFilm => ({
  blobs: {
    head: new Blob(),
    audio: new Blob(),
    film: new Blob([bytes]),
    tail: new Blob(),
  },
  pieces: [["film", 0, bytes.length]],
});

describe("запуск воркера", () => {
  it("просит взять страницу и ждёт этого", async () => {
    await startFilmWorker();
    expect(container.register).toHaveBeenCalledWith("/film-worker.js");
    expect(container.active.postMessage).toHaveBeenCalledWith("claim");
    // второй раз ждать нечего
    container.active.postMessage.mockClear();
    await startFilmWorker();
    expect(container.active.postMessage).not.toHaveBeenCalled();
  });

  it("страницу так и не взял — ошибка, а не вечное ожидание", async () => {
    vi.useFakeTimers();
    container.active.postMessage.mockReturnValue(undefined);
    const started = startFilmWorker();
    const failed = expect(started).rejects.toThrow("не запустился");
    await vi.advanceTimersByTimeAsync(10_000);
    await failed;
  });

  it("браузер без Service Worker — ошибка", async () => {
    vi.stubGlobal("navigator", {});
    await expect(startFilmWorker()).rejects.toThrow("не поддерживается");
  });
});

describe("плеер читает фильм через воркер", () => {
  const bytes = Uint8Array.from({ length: 5 * MEGABYTE }, (_, i) => i % 251);
  let worker: ReturnType<typeof startScript>;
  let opened: ReturnType<typeof openFilm>;

  beforeEach(async () => {
    worker = startScript([{ postMessage: container.deliver as never }]);
    await startFilmWorker();
    opened = openFilm(film(bytes));
  });
  afterEach(() => opened.close());

  it.each([
    ["bytes=0-1", 0, 1],
    ["bytes=100-", 100, 100 + 4 * MEGABYTE - 1],
    [`bytes=${5 * MEGABYTE - 3}-`, 5 * MEGABYTE - 3, 5 * MEGABYTE - 1],
    [undefined, 0, 4 * MEGABYTE - 1],
  ])("%s: байты с %i по %i, не больше 4 МБ", async (range, first, last) => {
    const response = (await worker.fetch(opened.url, range))!;
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe(
      `bytes ${first}-${last}/${bytes.length}`,
    );
    const body = new Uint8Array(await response.arrayBuffer());
    expect(body).toHaveLength(last - first + 1);
    expect(body.every((byte, i) => byte === bytes[first + i])).toBe(true);
  });

  it("дальше конца файла — 416", async () => {
    const response = await worker.fetch(
      opened.url,
      `bytes=${bytes.length + 5}-`,
    );
    expect(response!.status).toBe(416);
  });

  it("браузер не назвал вкладку — спрашиваем все, отвечает нужная", async () => {
    const other = {
      postMessage: (_: unknown, ports: MessagePort[]) =>
        ports[0]!.postMessage(null),
    };
    worker = startScript([
      other as never,
      { postMessage: container.deliver as never },
    ]);
    const response = await worker.fetch(opened.url, "bytes=0-1", "");
    expect(response!.status).toBe(206);
  });

  it("фильм закрыли или файл не читается — 404", async () => {
    opened.close();
    expect((await worker.fetch(opened.url, "bytes=0-"))!.status).toBe(404);
    const lost = film(bytes);
    lost.blobs.film.slice = () => {
      throw new DOMException("Диск отключили", "NotReadableError");
    };
    opened = openFilm(lost);
    expect((await worker.fetch(opened.url, "bytes=0-"))!.status).toBe(404);
  });

  it("остальные запросы не трогает", async () => {
    for (const url of [
      "/api/rooms",
      "/film/",
      "/media/demo.webm",
      "https://example.com/film/1.mp4",
    ]) {
      expect(await worker.fetch(url)).toBeUndefined();
    }
  });

  it("берёт страницу только по просьбе", () => {
    worker.say("awake");
    expect(worker.scope.clients.claim).not.toHaveBeenCalled();
    worker.say("claim");
    expect(worker.scope.clients.claim).toHaveBeenCalledOnce();
  });
});

it("пока фильм открыт, не даёт воркеру уснуть", async () => {
  await startFilmWorker();
  vi.useFakeTimers();
  const { close } = openFilm(film(new Uint8Array(1)));
  const { postMessage } = container.controller!;
  vi.advanceTimersByTime(30_000);
  expect(postMessage).toHaveBeenCalledTimes(3);
  close();
  vi.advanceTimersByTime(30_000);
  expect(postMessage).toHaveBeenCalledTimes(3);
});
