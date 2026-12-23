import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileCheck } from "./check-file";
import { findFix, type FixOffer } from "./fix-offer";
import type { AudioTrackInfo, FileInfo } from "./verdict";

beforeEach(() => vi.stubGlobal("AudioEncoder", class {}));
afterEach(() => vi.unstubAllGlobals());

const track = (
  number: number,
  codec: string,
  language = "rus",
): AudioTrackInfo => ({
  number,
  codec,
  codecString: codec === "ac3" ? "ac-3" : codec,
  language,
  channels: 6,
  isDefault: number === 1,
  name: null,
});
const film = (...audio: AudioTrackInfo[]): FileInfo => ({
  container: "mkv",
  mime: "video/x-matroska",
  videoCodecString: "avc1.640028",
  audio,
});
const check = (changes: Partial<FileCheck>): FileCheck => ({
  browser: "chrome",
  info: film(track(1, "ac3")),
  prediction: { status: "silent", reason: "unsupported-audio" },
  probe: "no-audio-signal",
  ...changes,
});

/** Кодеки, которые браузер играет. */
const plays =
  (...codecs: string[]) =>
  (type: string) =>
    codecs.some((codec) => type.includes(`"${codec}`));
const chrome = plays("avc1", "aac", "opus");
const firefox = plays("avc1", "hvc1", "aac", "opus");
const safari = plays("avc1", "hvc1", "aac", "ac-3");

const short = (offer: FixOffer | null) =>
  offer && [
    offer.reason,
    ...offer.tracks.map(
      ({ number, keepAudio }) =>
        `${number} ${keepAudio ? "как есть" : "перекодировать"}`,
    ),
  ];

describe("мешает звук", () => {
  it("звука не будет — предлагаем всё, что умеем раскодировать", () => {
    const info = film(track(1, "dts"), track(2, "ac3"), track(3, "eac3"));
    expect(short(findFix(check({ info }), chrome))).toEqual([
      "sound",
      "2 перекодировать",
      "3 перекодировать",
    ]);
  });

  it("проверка нашла звук — верим ей, а не прогнозу", () => {
    expect(findFix(check({ probe: "audio-detected" }), chrome)).toBeNull();
  });

  it("играет оригинал — предлагаем дубляж на другом языке", () => {
    const original = track(2, "aac", "eng");
    const info = film(track(1, "ac3"), original, track(3, "ac3", "eng"));
    const result = check({
      info,
      prediction: { status: "plays", track: original },
      probe: "audio-detected",
    });
    expect(short(findFix(result, chrome))).toEqual([
      "sound",
      "1 перекодировать",
    ]);
  });

  it.each<[string, Partial<FileCheck>]>([
    ["файл не прочитан", { info: null }],
    ["нет картинки", { probe: "no-picture" }],
    ["прогноза нет", { prediction: { status: "unknown" } }],
    ["чинить нечего", { info: film(track(1, "dts")) }],
  ])("%s — не предлагаем", (_, changes) => {
    expect(findFix(check(changes), chrome)).toBeNull();
  });
});

describe("мешает MKV", () => {
  const info = film(track(1, "aac", "eng"), track(2, "ac3"), track(3, "dts"));
  const unopened = {
    info,
    prediction: { status: "unsupported" },
    probe: "playback-failed",
  } as const;

  it("Safari не открыл файл: дорожки, которые играет сам, не трогаем", () => {
    const result = check({ browser: "safari", ...unopened });
    expect(short(findFix(result, safari))).toEqual([
      "container",
      "1 как есть",
      "2 как есть",
    ]);
  });

  it("старый Firefox не открыл файл: AC-3 ещё и перекодируем", () => {
    const result = check({ browser: "firefox", ...unopened });
    expect(short(findFix(result, firefox))).toEqual([
      "container",
      "1 как есть",
      "2 перекодировать",
    ]);
  });

  it("старый Safari не умеет сжимать звук: такие дорожки не предлагаем", () => {
    vi.unstubAllGlobals();
    const flac = film(track(1, "flac"), track(2, "ac3"));
    const result = check({ browser: "safari", ...unopened, info: flac });
    expect(short(findFix(result, safari))).toEqual(["container", "2 как есть"]);
  });

  it("Firefox играет HEVC в MKV, но теряет картинку при перемотке", () => {
    const original = track(1, "aac");
    const hevc = { ...film(original), videoCodecString: "hev1.2.4.L120.90" };
    const result = check({
      info: hevc,
      prediction: { status: "plays", track: original },
      probe: "audio-detected",
    });
    expect(short(findFix({ ...result, browser: "firefox" }, firefox))).toEqual([
      "container",
      "1 как есть",
    ]);
    expect(findFix({ ...result, browser: "chrome" }, safari)).toBeNull();
  });

  it.each<[string, Partial<FileInfo>]>([
    ["файл и так MP4", { container: "mp4" }],
    ["видео браузеру не знакомо", { videoCodecString: "av01.0.08M.08" }],
    ["видео не распознано", { videoCodecString: null }],
  ])("%s — новый контейнер не поможет", (_, changes) => {
    const broken = { ...unopened, info: { ...info, ...changes } };
    const result = check({ browser: "safari", ...broken });
    expect(findFix(result, safari)).toBeNull();
  });
});
