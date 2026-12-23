import { describe, expect, it } from "vitest";
import { fileCheckMessage } from "./file-check-message";

const track = {
  number: 1,
  codec: "aac",
  codecString: "mp4a.40.2",
  language: "rus",
  channels: 2,
  isDefault: true,
  name: null,
};

describe("fileCheckMessage", () => {
  const unsupportedAudio = {
    status: "silent",
    reason: "unsupported-audio",
  } as const;

  it("предлагает исправить неподдерживаемый звук", () => {
    expect(
      fileCheckMessage(unsupportedAudio, "no-audio-signal").canOfferAudioFix,
    ).toBe(true);
  });

  it("не предлагает исправление, если проба обнаружила звук", () => {
    expect(
      fileCheckMessage(unsupportedAudio, "audio-detected").canOfferAudioFix,
    ).toBe(false);
  });

  it("не предлагает исправление, если звуковой дорожки вообще нет", () => {
    expect(
      fileCheckMessage(
        { status: "silent", reason: "no-audio" },
        "no-audio-signal",
      ).canOfferAudioFix,
    ).toBe(false);
  });

  it("верит успешной пробе, даже если прогноза нет", () => {
    expect(fileCheckMessage({ status: "unknown" }, "audio-detected").text).toBe(
      "Видео воспроизводится со звуком.",
    );
  });

  it("звук без картинки не называет успешным воспроизведением", () => {
    expect(fileCheckMessage({ status: "unknown" }, "no-picture").text).toBe(
      "Браузер не показывает картинку этого видео. Попробуйте запустить в другом браузере.",
    );
  });

  it("предупреждает об ошибке, хотя прогноз был хорошим", () => {
    const message = fileCheckMessage(
      { status: "plays", track },
      "playback-failed",
    );
    expect(message.text).toContain("Браузер не смог воспроизвести файл");
    expect(message.canOfferAudioFix).toBe(false);
  });

  it("не выдаёт прогноз за проверку, если проба не закончилась", () => {
    expect(
      fileCheckMessage({ status: "plays", track }, "inconclusive").text,
    ).toContain("Не удалось проверить воспроизведение");
  });
});
