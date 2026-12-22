import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fixableTracks,
  fixAudio,
  type AudioFixEvent,
  type AudioFixRequest,
} from "./audio-fix";
import { reserveCopy } from "./fixed-copies";
import type { AudioTrackInfo, FileInfo } from "./verdict";

vi.mock("./fixed-copies", () => ({ reserveCopy: vi.fn() }));

const remove = vi.fn(async () => {});
const fixedFile = new File(["исправлено"], "copy.mp4");
const source = new File(["фильм"], "film.mkv");

class FakeWorker {
  static last: FakeWorker;
  onmessage: ((event: { data: AudioFixEvent }) => void) | null = null;
  onerror: (() => void) | null = null;
  request: AudioFixRequest | null = null;
  terminated = false;

  constructor() {
    FakeWorker.last = this;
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

beforeEach(() => {
  remove.mockClear();
  vi.mocked(reserveCopy).mockResolvedValue({
    folder: "fixed-audio",
    name: "copy.mp4",
    file: async () => fixedFile,
    remove,
  });
  vi.stubGlobal("Worker", FakeWorker);
});

afterEach(() => vi.unstubAllGlobals());

async function begin(controller = new AbortController()) {
  const onProgress = vi.fn();
  const result = fixAudio(source, {
    trackNumber: 2,
    signal: controller.signal,
    onProgress,
  });
  // ошибку проверяет сам тест, до этого она не должна считаться потерянной
  result.catch(() => {});
  await vi.waitFor(() => expect(FakeWorker.last?.request).not.toBeNull());
  return { result, onProgress, controller, worker: FakeWorker.last };
}

describe("fixAudio", () => {
  it("отдаёт воркеру задание, передаёт прогресс и возвращает копию", async () => {
    const { result, onProgress, worker } = await begin();
    expect(worker.request).toEqual({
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
    const { result, controller, worker } = await begin();
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.terminated).toBe(true);
    expect(remove).toHaveBeenCalledOnce();
  });

  it("кончилось место — ошибка с понятным текстом, файл удалён", async () => {
    const { result, worker } = await begin();
    worker.say({ type: "error", code: "no-space" });
    await expect(result).rejects.toMatchObject({
      code: "no-space",
      message: expect.stringContaining("Не хватило места"),
    });
    expect(remove).toHaveBeenCalledOnce();
  });

  it("воркер не загрузился — ошибка, а не вечное ожидание", async () => {
    const { result, worker } = await begin();
    worker.onerror?.();
    await expect(result).rejects.toMatchObject({ code: "failed" });
    expect(remove).toHaveBeenCalledOnce();
  });

  it("хранилище недоступно — воркер даже не запускаем", async () => {
    vi.mocked(reserveCopy).mockRejectedValue(new Error("SecurityError"));
    await expect(
      fixAudio(source, {
        trackNumber: 1,
        signal: new AbortController().signal,
        onProgress: vi.fn(),
      }),
    ).rejects.toMatchObject({ code: "no-storage" });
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
