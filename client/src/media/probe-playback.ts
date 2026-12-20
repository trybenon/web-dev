export type PlaybackProbe =
  | "audio-detected"
  | "no-audio-signal"
  | "browser-does-not-report"
  | "inconclusive";

type VideoWithAudioInfo = HTMLVideoElement & {
  webkitAudioDecodedByteCount?: number;
  mozHasAudio?: boolean;
};

const PROBE_SECONDS = 1.2;
const TIMEOUT_MS = 5_000;

export async function probePlayback(file: File): Promise<PlaybackProbe> {
  const video = document.createElement("video") as VideoWithAudioInfo;
  const url = URL.createObjectURL(file);
  const listeners = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;

  video.muted = true;
  video.playsInline = true;

  try {
    const advanced = await new Promise<boolean>((resolve) => {
      const options = { signal: listeners.signal };

      video.addEventListener(
        "timeupdate",
        () => {
          if (video.currentTime >= PROBE_SECONDS) resolve(true);
        },
        options,
      );

      video.addEventListener(
        "ended",
        () => resolve(video.currentTime > 0),
        options,
      );

      video.addEventListener("error", () => resolve(false), options);
      timeout = setTimeout(() => resolve(false), TIMEOUT_MS);

      video.src = url;
      void video.play().catch(() => resolve(false));
    });

    if (!advanced) return "inconclusive";

    if (typeof video.webkitAudioDecodedByteCount === "number") {
      return video.webkitAudioDecodedByteCount > 0
        ? "audio-detected"
        : "no-audio-signal";
    }

    if (typeof video.mozHasAudio === "boolean") {
      return video.mozHasAudio ? "audio-detected" : "no-audio-signal";
    }

    return "browser-does-not-report";
  } finally {
    clearTimeout(timeout);
    listeners.abort();
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
