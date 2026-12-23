import { readFileInfo } from "./read-file-info";
import { probePlayback, type PlaybackProbe } from "./probe-playback";
import {
  detectBrowser,
  verdict,
  type Browser,
  type FileInfo,
  type Verdict,
} from "./verdict";

export interface FileCheck {
  browser: Browser;
  info: FileInfo | null;
  prediction: Verdict;
  probe: PlaybackProbe;
}

export async function checkFile(file: File): Promise<FileCheck> {
  const browser = detectBrowser(navigator.userAgent);
  const info = await readFileInfo(file);
  const probe = await probePlayback(file);

  if (!info) {
    return { browser, info: null, prediction: { status: "unknown" }, probe };
  }

  const video = document.createElement("video");
  const prediction = verdict(
    browser,
    info,
    (type) => video.canPlayType(type) !== "",
  );

  return { browser, info, prediction, probe };
}
