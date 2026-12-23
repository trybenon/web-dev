import { losesCra } from "./hevc-cra";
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
  /** Этот браузер зависнет на перемотке и после подготовки. */
  seekBroken?: boolean;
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

  const seekBroken = info.cra && losesCra(navigator.userAgent);
  return { browser, info, prediction, probe, seekBroken };
}
