export type PlaybackProbe =
  | "audio-detected"
  | "no-audio-signal"
  | "browser-does-not-report"
  /** Звук идёт, а картинки нет: видеокодек браузеру не знаком. */
  | "no-picture"
  /** Браузер сам сообщил об ошибке: файл повреждён или не поддерживается. */
  | "playback-failed"
  /** Проверить не вышло: не успели за время пробы или запретили автозапуск. */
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
    const outcome = await new Promise<
      "advanced" | "playback-failed" | "inconclusive"
    >((resolve) => {
      const options = { signal: listeners.signal };

      video.addEventListener(
        "timeupdate",
        () => {
          if (video.currentTime >= PROBE_SECONDS) resolve("advanced");
        },
        options,
      );

      video.addEventListener(
        "ended",
        () => resolve(video.currentTime > 0 ? "advanced" : "inconclusive"),
        options,
      );

      video.addEventListener(
        "error",
        () => resolve("playback-failed"),
        options,
      );
      timeout = setTimeout(() => resolve("inconclusive"), TIMEOUT_MS);

      video.src = url;
      void video.play().catch((error: unknown) => {
        // запрет автозапуска ничего не говорит о самом файле
        const unsupported =
          error instanceof DOMException && error.name === "NotSupportedError";
        resolve(unsupported ? "playback-failed" : "inconclusive");
      });
    });

    if (outcome !== "advanced") return outcome;
    if (video.videoWidth === 0) return "no-picture";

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
