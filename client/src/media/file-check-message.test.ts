import { describe, expect, it } from "vitest";
import { fileCheckMessage } from "./file-check-message";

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
});
