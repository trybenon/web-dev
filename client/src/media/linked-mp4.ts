/**
 * MP4-«склейка»: файл, в котором видео — ссылка на исходный фильм.
 *
 * MP4 состоит из коробок «размер, имя, содержимое». Коробка moov — это
 * оглавление: для каждого кадра там записано, с какого байта он начинается.
 * Кадрам не обязательно идти подряд, поэтому оглавление может указывать
 * прямо внутрь чужого файла:
 *
 *   ftyp │ moov │ заголовок mdat │ новый звук │ исходный фильм целиком
 *
 * Браузер собирает такой файл через new Blob([начало, фильм]) и фильм
 * при этом не копирует. Весит всё это столько, сколько новый звук.
 */
import type { FramePlace } from "./frame-place";
import {
  childrenOf,
  findBox,
  HEADER_BYTES,
  readBoxes,
  readOffsets,
  viewOf,
  type Box,
} from "./mp4-boxes";

export const MDAT_HEADER_BYTES = 16;
/** Коробки, внутри которых только другие коробки. */
const CONTAINERS: ReadonlySet<string> = new Set([
  "trak",
  "mdia",
  "minf",
  "stbl",
]);

export function joinBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

function makeBox(type: string, ...content: Uint8Array[]): Uint8Array {
  const box = joinBytes([new Uint8Array(HEADER_BYTES), ...content]);
  viewOf(box).setUint32(0, box.length);
  for (let i = 0; i < 4; i++) box[4 + i] = type.charCodeAt(i);
  return box;
}

/** Таблица «версия, количество, записи» — так устроены stco, co64 и stsz. */
function makeTable(
  type: string,
  prefix: number[],
  values: number[],
  bytesPerValue: 4 | 8,
): Uint8Array {
  const start = (prefix.length + 1) * 4;
  const content = new Uint8Array(start + values.length * bytesPerValue);
  const view = viewOf(content);
  [...prefix, values.length].forEach((value, i) =>
    view.setUint32(i * 4, value),
  );
  values.forEach((value, i) => {
    if (bytesPerValue === 4) view.setUint32(start + i * 4, value);
    else view.setBigUint64(start + i * 8, BigInt(value));
  });
  return makeBox(type, content);
}

/** Пересобрать коробку: содержимое меняет edit, размеры сойдутся сами. */
function rebuild(box: Box, edit: (leaf: Box) => Uint8Array): Uint8Array {
  if (!CONTAINERS.has(box.type)) return edit(box);
  return makeBox(
    box.type,
    ...childrenOf(box).map((child) => rebuild(child, edit)),
  );
}

function contains(box: Box, type: string): boolean {
  if (box.type === type) return true;
  return (
    CONTAINERS.has(box.type) &&
    childrenOf(box).some((child) => contains(child, type))
  );
}

/** Места кадров, которые остаются в исходном файле. */
export interface FilmFrames {
  video: FramePlace[];
  /** Нет — звук новый и лежит в заготовке. */
  audio?: FramePlace[];
}

/**
 * Начало склейки: всё, что идёт перед исходным файлом, кроме самой заготовки.
 * Итоговый файл: [linkFrames(…), mp4, исходный файл].
 *
 * @param mp4 заготовка: времена кадров верные, а вместо кадров, которые
 *   остаются в исходном файле, пустышки
 * @param frames где лежат настоящие кадры, считая от начала исходного файла
 * @param sourceBytes сколько байт идёт после mp4
 */
export function linkFrames(
  mp4: Uint8Array,
  frames: FilmFrames,
  sourceBytes: number,
): Uint8Array<ArrayBuffer> {
  const boxes = readBoxes(mp4);
  const ftyp = findBox(boxes, "ftyp").bytes;
  const tracks = childrenOf(findBox(boxes, "moov"));

  const buildMoov = (mp4Start: number) => {
    const sourceStart = mp4Start + mp4.length;
    const linked = (places: FramePlace[]) => (leaf: Box) => {
      switch (leaf.type) {
        case "stsz":
          return makeTable(
            "stsz",
            [0, 0],
            places.map((frame) => frame.size),
            4,
          );
        // каждый кадр — отдельный кусок со своим адресом
        case "stsc":
          return makeBox("stsc", new Uint8Array(ONE_FRAME_PER_CHUNK));
        case "stco":
        case "co64":
          return makeTable(
            "co64",
            [0],
            places.map((frame) => sourceStart + frame.offset),
            8,
          );
        default:
          return leaf.bytes;
      }
    };
    const moved = (leaf: Box) =>
      leaf.type === "stco" || leaf.type === "co64"
        ? makeTable(
            "co64",
            [0],
            readOffsets(leaf).map((offset) => mp4Start + offset),
            8,
          )
        : leaf.bytes;

    return makeBox(
      "moov",
      ...tracks.map((box) => {
        if (contains(box, "vmhd")) return rebuild(box, linked(frames.video));
        return rebuild(box, frames.audio ? linked(frames.audio) : moved);
      }),
    );
  };

  // длина оглавления от адресов не зависит: они всегда по 8 байт
  const start = ftyp.length + buildMoov(0).length + MDAT_HEADER_BYTES;
  const mdat = makeBox("mdat", new Uint8Array(8));
  viewOf(mdat).setUint32(0, 1);
  viewOf(mdat).setBigUint64(
    8,
    BigInt(MDAT_HEADER_BYTES + mp4.length + sourceBytes),
  );
  return joinBytes([ftyp, buildMoov(start), mdat]);
}

/** stsc: версия 0, одна запись — «с первого куска по одному кадру». */
const ONE_FRAME_PER_CHUNK = [
  [0, 0, 0, 0],
  [0, 0, 0, 1],
  [0, 0, 0, 1],
  [0, 0, 0, 1],
  [0, 0, 0, 1],
].flat();
