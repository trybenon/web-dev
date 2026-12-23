/**
 * Где в файле MP4 лежит каждый кадр видео.
 *
 * Искать по всему файлу, как в MKV, не надо: места записаны в оглавлении
 * (коробка moov). Кадры сложены кусками, и нужны три таблицы:
 * - stco или co64: с какого байта начинается каждый кусок;
 * - stsc: сколько в куске кадров;
 * - stsz: сколько байт в каждом кадре.
 */
import { UnknownLayout, type FramePlace } from "./frame-place";
import {
  childrenOf,
  findBox,
  HEADER_BYTES,
  readBoxes,
  readHeader,
  readOffsets,
  viewOf,
  type Box,
} from "./mp4-boxes";

/** Самый длинный заголовок: размер, имя и размер ещё раз, восемью байтами. */
const LONG_HEADER_BYTES = 16;

/** Содержимое moov. Оно бывает и в начале файла, и в самом конце. */
async function readMoov(file: Blob): Promise<Box[]> {
  let at = 0;
  while (at + HEADER_BYTES <= file.size) {
    const header = await file.slice(at, at + LONG_HEADER_BYTES).arrayBuffer();
    const { type, size } = readHeader(new Uint8Array(header));
    if (size < HEADER_BYTES) break;
    if (type === "moov") {
      const moov = await file.slice(at, at + size).arrayBuffer();
      return childrenOf(readBoxes(new Uint8Array(moov))[0]!);
    }
    at += size;
  }
  throw new UnknownLayout("В MP4 нет оглавления");
}

function trackIdOf(track: Box): number {
  const { bytes } = findBox(childrenOf(track), "tkhd");
  // во второй версии коробки даты длиннее, и номер дорожки сдвинут
  return viewOf(bytes).getUint32(bytes[8] === 1 ? 28 : 20);
}

function tablesOf(track: Box): Box[] {
  return ["mdia", "minf", "stbl"].reduce(
    (boxes, type) => childrenOf(findBox(boxes, type)),
    childrenOf(track),
  );
}

/** Кадры дорожки в том порядке, в котором их декодируют. */
export async function* mp4Frames(
  file: Blob,
  trackId: number,
): AsyncGenerator<FramePlace, void> {
  const moov = await readMoov(file);
  // запись по частям: кадры перечислены не здесь, а рядом с каждой частью
  if (moov.some((box) => box.type === "mvex")) {
    throw new UnknownLayout("MP4 записан по частям");
  }
  const track = moov.find(
    (box) => box.type === "trak" && trackIdOf(box) === trackId,
  );
  if (!track) throw new UnknownLayout("В MP4 нет такой дорожки");

  const tables = tablesOf(track);
  const chunks = readOffsets(
    tables.find((box) => box.type === "co64") ?? findBox(tables, "stco"),
  );
  const sizes = viewOf(findBox(tables, "stsz").bytes);
  const sameSize = sizes.getUint32(12);
  const frameCount = sizes.getUint32(16);
  // запись stsc: с какого куска действует (счёт с единицы), кадров в куске
  const runs = viewOf(findBox(tables, "stsc").bytes);
  const runCount = runs.getUint32(12);
  const firstChunk = (run: number) => runs.getUint32(16 + run * 12);
  const framesPerChunk = (run: number) => runs.getUint32(20 + run * 12);

  let run = 0;
  let frame = 0;
  for (const [chunk, start] of chunks.entries()) {
    if (run + 1 < runCount && firstChunk(run + 1) === chunk + 1) run++;
    const end = Math.min(frame + framesPerChunk(run), frameCount);
    for (let offset = start; frame < end; frame++) {
      const size = sameSize || sizes.getUint32(20 + frame * 4);
      yield { offset, size };
      offset += size;
    }
  }
}
