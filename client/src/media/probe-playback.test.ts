// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probePlayback } from "./probe-playback";

const film = new File(["фильм"], "film.mp4");
let video: HTMLVideoElement;
let play: () => Promise<void>;

/** Свойства, которые у настоящего плеера меняет браузер. */
function set(values: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(video, name, { value, configurable: true });
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  play = () => Promise.resolve();
  video = document.createElement("video");
  set({
    play: () => play(),
    pause: vi.fn(),
    load: vi.fn(),
    videoWidth: 640,
    webkitAudioDecodedByteCount: 0,
  });
  vi.spyOn(document, "createElement").mockReturnValue(video);
  vi.stubGlobal("URL", {
    createObjectURL: () => "blob:film",
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("probePlayback", () => {
  it.each([
    ["звук есть", 500, "audio-detected"],
    ["звука нет", 0, "no-audio-signal"],
  ])("видео идёт, %s", async (_, bytes, expected) => {
    const probe = probePlayback(film);
    set({ currentTime: 1.3, webkitAudioDecodedByteCount: bytes });
    video.dispatchEvent(new Event("timeupdate"));
    await expect(probe).resolves.toBe(expected);
  });

  it("звук идёт, а картинки нет", async () => {
    const probe = probePlayback(film);
    set({ currentTime: 1.3, webkitAudioDecodedByteCount: 500, videoWidth: 0 });
    video.dispatchEvent(new Event("timeupdate"));
    await expect(probe).resolves.toBe("no-picture");
  });

  it("ошибка плеера — это ошибка, а не неизвестность", async () => {
    const probe = probePlayback(film);
    video.dispatchEvent(new Event("error"));
    await expect(probe).resolves.toBe("playback-failed");
  });

  it.each([
    ["NotSupportedError", "playback-failed"],
    ["NotAllowedError", "inconclusive"],
  ])("play() отклонён: %s", async (name, expected) => {
    play = () => Promise.reject(new DOMException("", name));
    await expect(probePlayback(film)).resolves.toBe(expected);
  });

  it("за время пробы ничего не случилось", async () => {
    const probe = probePlayback(film);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(probe).resolves.toBe("inconclusive");
  });
});
