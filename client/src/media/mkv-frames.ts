/**
 * Где в файле MKV лежит каждый кадр дорожки: смещение и размер в байтах.
 *
 * MKV — это дерево элементов «номер, размер, содержимое» (формат EBML).
 * Нас интересует одна ветка: Segment → Cluster → блоки с кадрами. Внутрь
 * нужных элементов заходим, остальные перешагиваем по размеру. Сами кадры
 * не читаем: нужны только их места.
 */
import { UnknownLayout, type FramePlace } from "./frame-place";

const SEGMENT = 0x18538067;
const CLUSTER = 0x1f43b675;
const BLOCK_GROUP = 0xa0;
const SIMPLE_BLOCK = 0xa3;
const BLOCK = 0xa1;
const CONTAINERS: ReadonlySet<number> = new Set([
  SEGMENT,
  CLUSTER,
  BLOCK_GROUP,
]);

const WINDOW_BYTES = 4 * 1024 * 1024;
/** Номер элемента — до 4 байт, размер — до 8. */
const HEADER_BYTES = 12;
/** Начало блока: номер дорожки, время, флаги и размеры склеенных кадров. */
const BLOCK_HEADER_BYTES = 4096;
/** Время блока (2 байта) и флаги (1 байт) идут сразу после номера дорожки. */
const BLOCK_TIME_AND_FLAGS = 3;
/** Несколько кадров в одном блоке: так часто пишут звук. */
const LACING = 0x06;
const XIPH_LACING = 0x02;
const FIXED_LACING = 0x04;

interface VarInt {
  value: number;
  length: number;
  /** Все биты единицы: размер неизвестен, так пишут прямые трансляции. */
  unknown: boolean;
}

/** Число переменной длины: сколько в нём байт, говорят старшие нули. */
function readVarInt(
  bytes: Uint8Array,
  at: number,
  keepMarker: boolean,
): VarInt {
  const first = bytes[at] ?? 0;
  const length = Math.clz32(first) - 23;
  if (length > 8 || at + length > bytes.length) {
    throw new UnknownLayout("Не похоже на элемент MKV");
  }
  const mask = 0xff >> length;
  let value = keepMarker ? first : first & mask;
  let unknown = (first & mask) === mask;
  for (let i = 1; i < length; i++) {
    const byte = bytes[at + i]!;
    value = value * 256 + byte;
    if (byte !== 0xff) unknown = false;
  }
  return { value, length, unknown };
}

/**
 * Размеры кадров, склеенных в один блок. Записаны все, кроме последнего:
 * ему достаётся остаток.
 *
 * @param at где в блоке начинается список размеров
 * @param blockBytes размер блока целиком
 */
function readLacing(
  block: Uint8Array,
  at: number,
  lacing: number,
  blockBytes: number,
): { start: number; sizes: number[] } {
  const count = block[at++]! + 1;
  if (lacing === FIXED_LACING) {
    const size = (blockBytes - at) / count;
    return { start: at, sizes: Array<number>(count).fill(size) };
  }
  const sizes: number[] = [];
  while (sizes.length < count - 1) {
    if (lacing === XIPH_LACING) {
      // 255 значит «и ещё следующий байт»
      let size = 0;
      while (block[at] === 255) size += block[at++]!;
      sizes.push(size + block[at++]!);
    } else {
      // EBML: первый размер целиком, дальше разница с предыдущим
      const { value, length } = readVarInt(block, at, false);
      at += length;
      const zero = 2 ** (7 * length - 1) - 1;
      sizes.push(sizes.length === 0 ? value : sizes.at(-1)! + value - zero);
    }
  }
  const known = sizes.reduce((sum, size) => sum + size, 0);
  return { start: at, sizes: [...sizes, blockBytes - at - known] };
}

/** Кадры дорожки по порядку. Файл читаем окнами, целиком в памяти он не нужен. */
export async function* mkvFrames(
  file: Blob,
  trackNumber: number,
): AsyncGenerator<FramePlace, void> {
  let window = new Uint8Array();
  let windowStart = 0;

  /** Заголовок элемента: из окна, а если его там нет — читаем новое окно. */
  async function readHeader(
    position: number,
    bytes = HEADER_BYTES,
  ): Promise<Uint8Array> {
    const end = Math.min(position + bytes, file.size);
    if (position < windowStart || end > windowStart + window.length) {
      const next = file.slice(position, position + WINDOW_BYTES);
      window = new Uint8Array(await next.arrayBuffer());
      windowStart = position;
    }
    return window.subarray(position - windowStart, end - windowStart);
  }

  let position = 0;
  while (position < file.size) {
    const element = await readHeader(position);
    const id = readVarInt(element, 0, true);
    const size = readVarInt(element, id.length, false);
    const content = position + id.length + size.length;

    if (CONTAINERS.has(id.value)) {
      position = content;
      continue;
    }
    if (size.unknown) throw new UnknownLayout("Размер элемента неизвестен");

    if (id.value === SIMPLE_BLOCK || id.value === BLOCK) {
      const block = await readHeader(content, BLOCK_HEADER_BYTES);
      const track = readVarInt(block, 0, false);
      if (track.value === trackNumber) {
        const skip = track.length + BLOCK_TIME_AND_FLAGS;
        const lacing = block[skip - 1]! & LACING;
        const { start, sizes } = lacing
          ? readLacing(block, skip, lacing, size.value)
          : { start: skip, sizes: [size.value - skip] };
        let offset = content + start;
        for (const size of sizes) {
          // если размеры не сойдутся с библиотекой, склейка остановится сама
          yield { offset, size };
          offset += size;
        }
      }
    }
    position = content + size.value;
  }
}
