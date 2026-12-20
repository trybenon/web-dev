import { readFileInfo } from "./read-file-info";
import { probePlayback, type PlaybackProbe } from "./probe-playback";
import { verdict, type Browser, type FileInfo, type Verdict } from "./verdict";

interface FileCheck {
  info: FileInfo | null;
  prediction: Verdict;
  probe: PlaybackProbe;
}

function detectBrowser(userAgent: string): Browser {
  const ua = userAgent.toLowerCase();

  if (ua.includes("edg/")) return "edge";
  if (ua.includes("firefox/")) return "firefox";
  if (ua.includes("chrome/") || ua.includes("chromium/")) return "chrome";
  if (ua.includes("safari/")) return "safari";
  return "other";
}

export async function checkFile(file: File): Promise<FileCheck> {
  const info = await readFileInfo(file);
  const probe = await probePlayback(file);

  if (!info) {
    return { info: null, prediction: { status: "unknown" }, probe };
  }

  const video = document.createElement("video");
  const browser = detectBrowser(navigator.userAgent);
  const prediction = verdict(
    browser,
    info,
    (type) => video.canPlayType(type) !== "",
  );

  return { info, prediction, probe };
}
