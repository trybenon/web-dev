export type Browser = "chrome" | "edge" | "firefox" | "safari" | "other";

export function detectBrowser(userAgent: string): Browser {
  const ua = userAgent.toLowerCase();

  if (ua.includes("edg/")) return "edge";
  if (ua.includes("firefox/")) return "firefox";
  if (ua.includes("chrome/") || ua.includes("chromium/")) return "chrome";
  if (ua.includes("safari/")) return "safari";
  return "other";
}

export type Container = "mkv" | "mp4" | "webm" | "other";

export interface AudioTrackInfo {
  number: number;
  codec: string | null;
  codecString: string | null;
  language: string;
  channels: number;
  isDefault: boolean;
  name: string | null;
}

export interface FileInfo {
  container: Container;
  mime: string;
  videoCodecString: string | null;
  audio: AudioTrackInfo[];
  /** Из оглавления файла: пригодится, пока сам фильм не открываем. */
  durationMs?: number | null;
  /** Опорные кадры HEVC — CRA (hevc-cra.ts). */
  cra?: boolean;
}

export type CanPlay = (type: string) => boolean;

const OVERRIDES: ReadonlyArray<{
  browser: Browser;
  container: Container;
  codec: string;
  sound: boolean;
}> = [
  { browser: "safari", container: "mp4", codec: "flac", sound: false },
  { browser: "safari", container: "mp4", codec: "opus", sound: true },
];

export function audioPlayable(
  browser: Browser,
  info: FileInfo,
  track: AudioTrackInfo,
  canPlay: CanPlay,
): boolean {
  const override = OVERRIDES.find(
    (rule) =>
      rule.browser === browser &&
      rule.container === info.container &&
      rule.codec === track.codec,
  );

  if (override) return override.sound;
  if (track.codec === null || track.codecString === null) return false;

  return canPlay(`${info.mime}; codecs="${track.codecString}"`);
}

export type Verdict =
  | { status: "plays"; track: AudioTrackInfo }
  | { status: "silent"; reason: "no-audio" | "unsupported-audio" }
  | { status: "unknown" }
  | { status: "unsupported" };

function audioCandidates(browser: Browser, info: FileInfo): AudioTrackInfo[] {
  const enabledOnly =
    info.container === "mp4" &&
    (browser === "chrome" || browser === "edge" || browser === "safari");

  if (!enabledOnly) return info.audio;

  const enabled = info.audio.filter((track) => track.isDefault);
  return enabled.length > 0 ? enabled : info.audio.slice(0, 1);
}

export function verdict(
  browser: Browser,
  info: FileInfo,
  canPlay: CanPlay,
): Verdict {
  if (info.container === "other" || !info.videoCodecString) {
    return { status: "unknown" };
  }

  if (browser === "safari" && info.container === "mkv") {
    return { status: "unsupported" };
  }

  const videoType = `${info.mime}; codecs="${info.videoCodecString}"`;

  if (!canPlay(videoType)) {
    return { status: "unsupported" };
  }

  if (info.audio.length === 0) {
    return { status: "silent", reason: "no-audio" };
  }

  const candidates = audioCandidates(browser, info);
  const playing = candidates.find((track) =>
    audioPlayable(browser, info, track, canPlay),
  );

  if (playing) {
    return { status: "plays", track: playing };
  }

  const hasUnknownCodec = candidates.some(
    (track) => track.codec === null || track.codecString === null,
  );

  if (hasUnknownCodec) {
    return { status: "unknown" };
  }

  return { status: "silent", reason: "unsupported-audio" };
}
