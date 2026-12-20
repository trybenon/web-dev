import { describe, expect, it, vi } from "vitest";
import { verdict, type AudioTrackInfo, type FileInfo } from "./verdict";

const aac: AudioTrackInfo = {
  number: 1,
  codec: "aac",
  codecString: "mp4a.40.2",
  language: "rus",
  channels: 2,
  isDefault: true,
  name: null,
};

const ac3: AudioTrackInfo = {
  ...aac,
  codec: "ac3",
  codecString: "ac-3",
};

const mp4: FileInfo = {
  container: "mp4",
  mime: "video/mp4",
  videoCodecString: "avc1.42001e",
  audio: [aac],
};

const mkv: FileInfo = {
  ...mp4,
  container: "mkv",
  mime: "video/x-matroska",
  audio: [ac3],
};

describe("verdict", () => {
  it("предсказывает воспроизведение MP4 с AAC", () => {
    const canPlay = vi.fn(() => true);

    expect(verdict("chrome", mp4, canPlay)).toEqual({
      status: "plays",
      track: aac,
    });
  });

  it("предсказывает картинку без звука, если AC-3 не поддерживается", () => {
    const canPlay = vi.fn(
      (type: string) => type === 'video/x-matroska; codecs="avc1.42001e"',
    );

    expect(verdict("chrome", mkv, canPlay)).toEqual({
      status: "silent",
      reason: "unsupported-audio",
    });
    expect(canPlay).toHaveBeenCalledWith('video/x-matroska; codecs="ac-3"');
  });

  it("не проверяет звук, если браузер не поддерживает картинку", () => {
    const canPlay = vi.fn(() => false);

    expect(verdict("chrome", mp4, canPlay)).toEqual({
      status: "unsupported",
    });
    expect(canPlay).toHaveBeenCalledTimes(1);
  });

  it("не считает выключенную дорожку AAC доступной в MP4 в Chrome", () => {
    const file: FileInfo = {
      ...mp4,
      audio: [ac3, { ...aac, number: 2, isDefault: false }],
    };
    const canPlay = vi.fn((type: string) => !type.includes('"ac-3"'));

    expect(verdict("chrome", file, canPlay)).toEqual({
      status: "silent",
      reason: "unsupported-audio",
    });
    expect(canPlay).not.toHaveBeenCalledWith('video/mp4; codecs="mp4a.40.2"');
  });

  it("возвращает unknown для неизвестного контейнера", () => {
    const canPlay = vi.fn(() => true);
    const file: FileInfo = { ...mp4, container: "other" };

    expect(verdict("chrome", file, canPlay)).toEqual({ status: "unknown" });
    expect(canPlay).not.toHaveBeenCalled();
  });

  it("возвращает unknown, если не удалось определить видеокодек", () => {
    const canPlay = vi.fn(() => true);
    const file: FileInfo = { ...mp4, videoCodecString: null };

    expect(verdict("chrome", file, canPlay)).toEqual({ status: "unknown" });
    expect(canPlay).not.toHaveBeenCalled();
  });
});
