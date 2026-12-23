import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fixAudio,
  type AudioFixErrorCode,
  type AudioFixEvent,
  type AudioFixRequest,
  type FixMethod,
} from "./audio-fix";
import type { Piece } from "./film-parts";
import { openFilm, startFilmWorker } from "./film-url";
import { reserveCopy } from "./fixed-copies";
import { probePlayback } from "./probe-playback";

vi.mock("./fixed-copies", () => ({ reserveCopy: vi.fn() }));
vi.mock("./film-url", () => ({ openFilm: vi.fn(), startFilmWorker: vi.fn() }));
vi.mock("./probe-playback", () => ({ probePlayback: vi.fn() }));

const remove = vi.fn(async () => {});
const fixedFile = new File(["исправлено"], "copy.mp4");
const source = new File(["фильм"], "film.mkv");

const closeFilm = vi.fn();
/** Что сейчас открыто через URL.createObjectURL. */
const opened = new Map<string, Blob>();

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) Chrome/155.0.0.0 Safari/537.36";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Firefox/150.0";
const SAFARI = "Mozilla/5.0 (Macintosh) Version/18.6 Safari/605.1.15";
const use = (userAgent: string) => vi.stubGlobal("navigator", { userAgent });

class FakeWorker {
  /** Все воркеры теста по порядку: на каждое задание создаётся свой. */
  static all: FakeWorker[] = [];
  onmessage: ((event: { data: AudioFixEvent }) => void) | null = null;
  onerror: (() => void) | null = null;
  request: AudioFixRequest | null = null;
  terminated = false;

  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(request: AudioFixRequest) {
    this.request = request;
  }
  terminate() {
    this.terminated = true;
  }
  say(data: AudioFixEvent) {
    this.onmessage?.({ data });
  }
}

const part = (text: string) => new TextEncoder().encode(text);
const size = (text: string) => part(text).length;
/** Ответ воркера. Фильм в нём целиком или, у маленького пробника, пустой. */
function linked(tail = "", film = source.size): AudioFixEvent {
  const pieces: Piece[] = [
    ["head", 0, size("оглавление|")],
    ["audio", 0, size("звук|")],
    ["film", 0, film],
    ["tail", 0, size(tail)],
  ];
  return {
    type: "linked",
    head: part("оглавление|"),
    audio: part("звук|"),
    tail: part(tail),
    pieces,
  };
}
const failure = (code: AudioFixErrorCode): AudioFixEvent => ({
  type: "error",
  code,
});

beforeEach(() => {
  FakeWorker.all = [];
  remove.mockClear();
  vi.mocked(reserveCopy)
    .mockReset()
    .mockResolvedValue({
      folder: "fixed-audio",
      name: "copy.mp4",
      file: async () => fixedFile,
      remove,
    });
  vi.mocked(probePlayback).mockReset().mockResolvedValue("audio-detected");
  vi.mocked(startFilmWorker).mockReset().mockResolvedValue();
  vi.mocked(openFilm)
    .mockReset()
    .mockReturnValue({ url: "/film/1.mp4", close: closeFilm });
  closeFilm.mockClear();
  opened.clear();
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    const url = `blob:${opened.size}`;
    opened.set(url, blob as Blob);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    opened.delete(url);
  });
  vi.stubGlobal("Worker", FakeWorker);
  use(CHROME);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function begin(method: FixMethod) {
  const controller = new AbortController();
  const onProgress = vi.fn();
  const result = fixAudio(source, {
    method,
    trackNumber: 2,
    keepAudio: false,
    signal: controller.signal,
    onProgress,
  });
  // ошибку проверяет сам тест, до этого она не должна считаться потерянной
  result.catch(() => {});
  return { result, onProgress, controller };
}

/** Дождаться задания с этим номером. У склейки 0 — пробник, 1 — весь фильм. */
async function task(number: number): Promise<FakeWorker> {
  await vi.waitFor(() => expect(FakeWorker.all[number]?.request).toBeTruthy());
  return FakeWorker.all[number]!;
}

describe("fixAudio: склейка", () => {
  it("сначала пробник, потом весь фильм; на диск не пишем", async () => {
    const { result, onProgress } = begin("link");
    const sample = await task(0);
    const request = {
      mode: "link",
      source,
      trackNumber: 2,
      keepAudio: false,
      sequential: false,
    };
    expect(sample.request).toEqual({ ...request, sampleSeconds: 3 });
    sample.say({ type: "progress", value: 0.9 });
    expect(onProgress).not.toHaveBeenCalled();
    sample.say(linked("кадры"));

    const film = await task(1);
    expect(film.request).toEqual(request);
    film.say({ type: "progress", value: 0.4 });
    expect(onProgress).toHaveBeenCalledWith(0.4);
    film.say(linked());

    const sampleFile = vi.mocked(probePlayback).mock.lastCall![0];
    expect(await sampleFile.text()).toBe("оглавление|звук|фильмкадры");
    const fixed = await result;
    expect(await opened.get(fixed.url)!.text()).toBe("оглавление|звук|фильм");
    expect(FakeWorker.all.every((worker) => worker.terminated)).toBe(true);
    expect(reserveCopy).not.toHaveBeenCalled();
    expect(startFilmWorker).not.toHaveBeenCalled();
    await fixed.remove();
    expect(opened.size).toBe(0);
  });

  it("браузер пробник не сыграл — просим копию, но сами её не делаем", async () => {
    vi.mocked(probePlayback).mockResolvedValue("inconclusive");
    const { result } = begin("link");
    (await task(0)).say(linked());
    await expect(result).rejects.toMatchObject({ code: "needs-copy" });
    expect(FakeWorker.all).toHaveLength(1);
    expect(reserveCopy).not.toHaveBeenCalled();
  });

  it.each([
    ["такой файл не склеить", 0],
    ["кадры не сошлись посреди фильма", 1],
  ])("%s — тоже просим копию", async (_, at) => {
    const { result } = begin("link");
    if (at === 1) (await task(0)).say(linked());
    (await task(at)).say(failure("unsupported"));
    await expect(result).rejects.toMatchObject({ code: "needs-copy" });
    expect(reserveCopy).not.toHaveBeenCalled();
  });

  it.each([
    ["файл не читается", 0, "read-failed"],
    ["звук сломался после удачного пробника", 1, "failed"],
  ] as const)("%s — копия не поможет, обычная ошибка", async (_, at, code) => {
    const { result } = begin("link");
    if (at === 1) (await task(0)).say(linked());
    (await task(at)).say(failure(code));
    await expect(result).rejects.toMatchObject({ code });
  });

  it("отмена останавливает воркер", async () => {
    const { result, controller } = begin("link");
    const sample = await task(0);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(sample.terminated).toBe(true);
  });

  it("отменили, пока шла проба, — копию уже не просим", async () => {
    const { result, controller } = begin("link");
    vi.mocked(probePlayback).mockImplementation(async () => {
      controller.abort();
      return "inconclusive";
    });
    (await task(0)).say(linked());
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe.each([
  ["Firefox", FIREFOX],
  ["Safari", SAFARI],
])("fixAudio: склейка через Service Worker, %s", (_, userAgent) => {
  beforeEach(() => use(userAgent));

  it("пробник без фильма, а сам фильм — по адресу воркера", async () => {
    const { result } = begin("link");
    const sample = await task(0);
    expect(sample.request).toMatchObject({ sequential: true });
    sample.say(linked("кадры", 0));
    (await task(1)).say(linked());

    const sampleFile = vi.mocked(probePlayback).mock.lastCall![0];
    expect(await sampleFile.text()).toBe("оглавление|звук|кадры");
    const fixed = await result;
    expect(fixed.url).toBe("/film/1.mp4");
    expect(vi.mocked(openFilm).mock.lastCall![0].blobs.film).toBe(source);
    expect(closeFilm).not.toHaveBeenCalled();
    await fixed.remove();
    expect(closeFilm).toHaveBeenCalledOnce();
  });

  it("воркер не запустился — сразу просим копию", async () => {
    vi.spyOn(console, "warn").mockReturnValue();
    vi.mocked(startFilmWorker).mockRejectedValue(new Error("приватное окно"));
    const { result } = begin("link");
    await expect(result).rejects.toMatchObject({ code: "needs-copy" });
    expect(FakeWorker.all).toHaveLength(0);
  });

  it("отменили, пока воркер запускался, — ничего не делаем", async () => {
    const { result, controller } = begin("link");
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeWorker.all).toHaveLength(0);
  });
});

describe("fixAudio: копия", () => {
  async function beginCopy() {
    return { ...begin("copy"), worker: await task(0) };
  }

  it("отдаёт воркеру задание, передаёт прогресс и возвращает копию", async () => {
    const { result, onProgress, worker } = await beginCopy();
    expect(worker.request).toEqual({
      mode: "copy",
      source,
      trackNumber: 2,
      folder: "fixed-audio",
      name: "copy.mp4",
    });
    worker.say({ type: "progress", value: 0.4 });
    expect(onProgress).toHaveBeenCalledWith(0.4);
    worker.say({ type: "done" });

    const fixed = await result;
    expect(opened.get(fixed.url)).toBe(fixedFile);
    expect(worker.terminated).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    await fixed.remove();
    expect(opened.size).toBe(0);
    expect(remove).toHaveBeenCalledOnce();
  });

  it("отмена останавливает воркер и удаляет недописанный файл", async () => {
    const { result, controller, worker } = await beginCopy();
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.terminated).toBe(true);
    expect(remove).toHaveBeenCalledOnce();
  });

  it("кончилось место — ошибка с понятным текстом, файл удалён", async () => {
    const { result, worker } = await beginCopy();
    worker.say(failure("no-space"));
    await expect(result).rejects.toMatchObject({
      code: "no-space",
      message: expect.stringContaining("Не хватило места"),
    });
    expect(remove).toHaveBeenCalledOnce();
  });

  it("воркер не загрузился — ошибка, а не вечное ожидание", async () => {
    const { result, worker } = await beginCopy();
    worker.onerror?.();
    await expect(result).rejects.toMatchObject({ code: "failed" });
    expect(remove).toHaveBeenCalledOnce();
  });

  it("хранилище недоступно — воркер не запускаем", async () => {
    vi.mocked(reserveCopy).mockRejectedValue(new Error("SecurityError"));
    const { result } = begin("copy");
    await expect(result).rejects.toMatchObject({ code: "no-storage" });
    expect(FakeWorker.all).toHaveLength(0);
  });
});
