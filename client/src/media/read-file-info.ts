import type { InputVideoTrack } from "mediabunny";
import { isCra } from "./hevc-cra";
import type { AudioTrackInfo, Container, FileInfo } from "./verdict";

function detectContainer(mime: string): Container {
  if (mime.includes("matroska")) return "mkv";
  if (mime.includes("webm")) return "webm";
  if (mime === "video/mp4") return "mp4";
  return "other";
}

/** Смотрим на опорный кадр из середины: первый в файле почти всегда обычный. */
async function hasCra(
  video: InputVideoTrack,
  durationS: number | null,
): Promise<boolean> {
  try {
    if ((await video.getCodec()) !== "hevc") return false;
    const { EncodedPacketSink } = await import("mediabunny");
    const config = await video.getDecoderConfig();
    const hvcc = config?.description;
    if (!hvcc) return false;
    const bytes = ArrayBuffer.isView(hvcc)
      ? new Uint8Array(hvcc.buffer, hvcc.byteOffset, hvcc.byteLength)
      : new Uint8Array(hvcc);
    const packet = await new EncodedPacketSink(video).getKeyPacket(
      (durationS ?? 0) / 2,
    );
    // в байте 21 лежит, сколько байт занимает длина каждой части кадра
    return packet !== null && isCra(packet.data, (bytes[21]! & 3) + 1);
  } catch {
    return false;
  }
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
    const durationS = await input.getDurationFromMetadata();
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
      durationMs: durationS ? Math.round(durationS * 1000) : null,
      cra: video ? await hasCra(video, durationS) : false,
    };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}
