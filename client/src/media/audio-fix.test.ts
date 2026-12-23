import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fixableTracks,
  firstFixMethod,
  fixAudio,
  type AudioFixErrorCode,
  type AudioFixEvent,
  type AudioFixRequest,
  type FixMethod,
} from "./audio-fix";
import { reserveCopy } from "./fixed-copies";
import { probePlayback } from "./probe-playback";
import type { AudioTrackInfo, FileInfo } from "./verdict";

vi.mock("./fixed-copies", () => ({ reserveCopy: vi.fn() }));
vi.mock("./probe-playback", () => ({ probePlayback: vi.fn() }));

const remove = vi.fn(async () => {});
const fixedFile = new File(["исправлено"], "copy.mp4");
const source = new File(["фильм"], "film.mkv");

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
const linked = (tail: string[] = []): AudioFixEvent => ({
  type: "linked",
  head: [part("оглавление|"), part("звук|")],
  tail: tail.map(part),
});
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
  vi.stubGlobal("Worker", FakeWorker);
});

afterEach(() => vi.unstubAllGlobals());

function begin(method: FixMethod) {
  const controller = new AbortController();
  const onProgress = vi.fn();
  const result = fixAudio(source, {
    method,
    trackNumber: 2,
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

it.each<[string, string, FixMethod]>([
  ["Chrome", "Mozilla/5.0 (X11; Linux x86_64) Chrome/155.0.0.0", "link"],
  [
    "Firefox",
    "Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Firefox/150.0",
    "copy",
  ],
])("%s: с чего начинаем исправление", (_, userAgent, method) => {
  vi.stubGlobal("navigator", { userAgent });
  expect(firstFixMethod()).toBe(method);
});

describe("fixAudio: склейка", () => {
  it("сначала пробник, потом весь фильм; на диск не пишем", async () => {
    const { result, onProgress } = begin("link");
    const sample = await task(0);
    expect(sample.request).toEqual({
      mode: "link",
      source,
      trackNumber: 2,
      sampleSeconds: 3,
    });
    sample.say({ type: "progress", value: 0.9 });
    expect(onProgress).not.toHaveBeenCalled();
    sample.say(linked(["кадры"]));

    const film = await task(1);
    expect(film.request).toEqual({ mode: "link", source, trackNumber: 2 });
    film.say({ type: "progress", value: 0.4 });
    expect(onProgress).toHaveBeenCalledWith(0.4);
    film.say(linked());

    const sampleFile = vi.mocked(probePlayback).mock.lastCall![0];
    expect(await sampleFile.text()).toBe("оглавление|звук|фильмкадры");
    const fixed = await result;
    expect(await fixed.file.text()).toBe("оглавление|звук|фильм");
    expect(FakeWorker.all.every((worker) => worker.terminated)).toBe(true);
    expect(reserveCopy).not.toHaveBeenCalled();
    await fixed.remove();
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
    expect(fixed.file).toBe(fixedFile);
    expect(worker.terminated).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    await fixed.remove();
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

describe("fixableTracks", () => {
  const track = (
    number: number,
    codec: string | null,
    language = "rus",
  ): AudioTrackInfo => ({
    number,
    codec,
    codecString: codec,
    language,
    channels: 6,
    isDefault: number === 1,
    name: null,
  });
  const info = (...audio: AudioTrackInfo[]): FileInfo => ({
    container: "mkv",
    mime: "video/x-matroska",
    videoCodecString: "avc1.640028",
    audio,
  });
  const silent = { status: "silent", reason: "unsupported-audio" } as const;
  const numbers = (tracks: AudioTrackInfo[]) => tracks.map((t) => t.number);

  it("звука не будет — предлагаем всё, что умеем раскодировать", () => {
    const film = info(track(1, "dts"), track(2, "ac3"), track(3, "eac3"));
    expect(
      numbers(fixableTracks(film, silent, "browser-does-not-report")),
    ).toEqual([2, 3]);
  });

  it("проверка нашла звук — верим ей, а не прогнозу", () => {
    expect(
      fixableTracks(info(track(1, "ac3")), silent, "audio-detected"),
    ).toEqual([]);
  });

  it("играет оригинал — предлагаем дубляж на другом языке", () => {
    const original = track(2, "aac", "eng");
    const film = info(track(1, "ac3"), original, track(3, "ac3", "eng"));
    const plays = { status: "plays", track: original } as const;
    expect(numbers(fixableTracks(film, plays, "audio-detected"))).toEqual([1]);
  });

  it("файл не прочитан или видео не поддерживается — не предлагаем", () => {
    const film = info(track(1, "ac3"));
    expect(fixableTracks(null, silent, "inconclusive")).toEqual([]);
    expect(fixableTracks(film, silent, "playback-failed")).toEqual([]);
    expect(fixableTracks(film, silent, "no-picture")).toEqual([]);
    expect(
      fixableTracks(film, { status: "unsupported" }, "inconclusive"),
    ).toEqual([]);
  });
});
