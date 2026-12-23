/**
 * Чтение коробок MP4. Файл MP4 состоит из коробок «размер, имя, содержимое»,
 * и внутри одних коробок лежат другие.
 */

export interface Box {
  type: string;
  /** Коробка целиком, вместе с заголовком. */
  bytes: Uint8Array;
}

/** Обычный заголовок: размер и имя, по 4 байта. */
export const HEADER_BYTES = 8;

export const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function readHeader(header: Uint8Array): { type: string; size: number } {
  const view = viewOf(header);
  const short = view.getUint32(0);
  return {
    type: String.fromCharCode(...header.subarray(4, HEADER_BYTES)),
    // 1 — размер не влез в 4 байта и записан следом восемью
    size: short === 1 ? Number(view.getBigUint64(HEADER_BYTES)) : short,
  };
}

export function readBoxes(bytes: Uint8Array): Box[] {
  const boxes: Box[] = [];
  let at = 0;
  while (at < bytes.length) {
    const { type, size } = readHeader(bytes.subarray(at));
    if (size < HEADER_BYTES) throw new Error("Повреждённая коробка MP4");
    boxes.push({ type, bytes: bytes.subarray(at, at + size) });
    at += size;
  }
  return boxes;
}

export const childrenOf = (box: Box) =>
  readBoxes(box.bytes.subarray(HEADER_BYTES));

export function findBox(boxes: Box[], type: string): Box {
  const box = boxes.find((candidate) => candidate.type === type);
  if (!box) throw new Error(`В MP4 нет коробки ${type}`);
  return box;
}

/** Адреса кусков из stco (по 4 байта) или co64 (по 8). */
export function readOffsets(box: Box): number[] {
  const view = viewOf(box.bytes);
  const count = view.getUint32(12);
  return Array.from({ length: count }, (_, i) =>
    box.type === "co64"
      ? Number(view.getBigUint64(16 + i * 8))
      : view.getUint32(16 + i * 4),
  );
}
