/**
 * Что предложить человеку после проверки файла. Причин две:
 * - sound: видео идёт, но звук этот браузер не играет;
 * - container: видео и звук браузеру знакомы, мешает сам MKV.
 */
import type { FileCheck } from "./check-file";
import {
  audioPlayable,
  type AudioTrackInfo,
  type Browser,
  type CanPlay,
  type FileInfo,
} from "./verdict";

export interface FixTrack extends AudioTrackInfo {
  /** Браузер сыграет этот звук сам, если переложить его в MP4. */
  keepAudio: boolean;
}

export interface FixOffer {
  reason: "sound" | "container";
  /** Дорожки на выбор. Не пустой список. */
  tracks: FixTrack[];
  /** Перемотка не заработает и после исправления: предупреждаем сразу. */
  seekBroken?: boolean;
}

/** AC-3 и E-AC-3 читает расширение Mediabunny, FLAC — сам браузер. */
const DECODABLE: ReadonlySet<string | null> = new Set(["ac3", "eac3", "flac"]);

const MP4 = "video/mp4";

function videoPlaysInMp4(info: FileInfo, canPlay: CanPlay): boolean {
  // то же видео HEVC: hev1 — запись из MKV, hvc1 — из MP4.
  // Safari понимает только вторую
  const codec = info.videoCodecString?.replace(/^hev1/, "hvc1");
  return Boolean(codec && canPlay(`${MP4}; codecs="${codec}"`));
}

/** MKV, который этот браузер не откроет или не сможет перематывать. */
export function containerIsBad(
  { browser, info, probe }: FileCheck,
  canPlay: CanPlay,
): boolean {
  if (info?.container !== "mkv" || !videoPlaysInMp4(info, canPlay)) {
    return false;
  }
  // Safari и Firefox до версии 145 не открывают MKV вообще
  if (probe === "playback-failed") return true;
  // Firefox теряет картинку при перемотке HEVC в MKV (bugzilla 2091293)
  return browser === "firefox" && /^(hev1|hvc1)/.test(info.videoCodecString!);
}

function fixTracks(
  browser: Browser,
  info: FileInfo,
  canPlay: CanPlay,
): FixTrack[] {
  const mp4: FileInfo = { ...info, container: "mp4", mime: MP4 };
  // до версии 26 Safari не умеет сжимать звук
  const canEncode = "AudioEncoder" in globalThis;
  return info.audio
    .map((track) => ({
      ...track,
      keepAudio: audioPlayable(browser, mp4, track, canPlay),
    }))
    .filter(
      (track) => track.keepAudio || (canEncode && DECODABLE.has(track.codec)),
    );
}

export function findFix(check: FileCheck, canPlay: CanPlay): FixOffer | null {
  const { browser, info, prediction, probe } = check;
  if (!info) return null;
  const offer = (reason: FixOffer["reason"], tracks: FixTrack[]) =>
    tracks.length > 0 ? { reason, tracks, seekBroken: check.seekBroken } : null;

  const tracks = fixTracks(browser, info, canPlay);
  if (containerIsBad(check, canPlay)) return offer("container", tracks);

  // само видео не идёт: новый звук его не починит
  if (probe === "playback-failed" || probe === "no-picture") return null;
  const silent = tracks.filter((track) => DECODABLE.has(track.codec));

  if (prediction.status === "silent") {
    // проверка на деле главнее прогноза: звук есть — чинить нечего
    return probe === "audio-detected" ? null : offer("sound", silent);
  }
  if (prediction.status === "plays") {
    // дубляж в AC-3 рядом с оригиналом в AAC: браузер молча сыграет оригинал
    const playing = prediction.track.language;
    return offer(
      "sound",
      silent.filter((track) => track.language !== playing),
    );
  }
  return null;
}
