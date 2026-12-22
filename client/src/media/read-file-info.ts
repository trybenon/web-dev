import type { AudioTrackInfo, Container, FileInfo } from "./verdict";

function detectContainer(mime: string): Container {
  if (mime.includes("matroska")) return "mkv";
  if (mime.includes("webm")) return "webm";
  if (mime === "video/mp4") return "mp4";
  return "other";
}

export async function readFileInfo(file: Blob): Promise<FileInfo | null> {
  const { Input, BlobSource, ALL_FORMATS } = await import("mediabunny");

  const input = new Input({
    source: new BlobSource(file),
    formats: ALL_FORMATS,
  });

  try {
    const format = await input.getFormat();
    const video = await input.getPrimaryVideoTrack();
    const tracks = await input.getAudioTracks();
    const audio: AudioTrackInfo[] = [];

    for (const track of tracks) {
      const codec = await track.getCodec();
      const disposition = await track.getDisposition();

      audio.push({
        number: track.number,
        codec,
        codecString: codec ? await track.getCodecParameterString() : null,
        language: await track.getLanguageCode(),
        channels: await track.getNumberOfChannels(),
        isDefault: disposition.default,
        name: await track.getName(),
      });
    }

    return {
      container: detectContainer(format.mimeType),
      mime: format.mimeType,
      videoCodecString: video ? await video.getCodecParameterString() : null,
      audio,
    };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}
