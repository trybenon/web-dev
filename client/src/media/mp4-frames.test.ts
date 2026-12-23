import { describe, expect, it } from "vitest";
import { UnknownLayout, type FramePlace } from "./frame-place";
import { mp4Frames } from "./mp4-frames";

const u32 = (value: number) => [
  value >>> 24,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
];
/** Коробка MP4: размер, имя, содержимое. */
const box = (type: string, ...content: number[]) => [
  ...u32(8 + content.length),
  ...new TextEncoder().encode(type),
  ...content,
];
/** Таблица: версия, поля по 4 байта. */
const table = (type: string, ...fields: number[]) =>
  box(type, 0, 0, 0, 0, ...fields.flatMap(u32));

const track = (tkhd: number[], ...tables: number[][]) =>
  box(
    "trak",
    ...tkhd,
    ...box("mdia", ...box("minf", ...box("stbl", ...tables.flat()))),
  );

const MDAT_CONTENT = 28;
const start = [
  ...box("ftyp", 0, 0, 0, 0),
  // пустая коробка из одного заголовка: ffmpeg ставит такую перед mdat
  ...box("free"),
  ...box("mdat", 1, 2, 3, 50, 51, 4, 5, 6, 7),
];
const video = track(
  table("tkhd", 0, 0, 1),
  table("stsz", 0, 4, 2, 1, 3, 1),
  // с первого куска по два кадра, со второго по одному
  table("stsc", 2, 1, 2, 1, 2, 1, 1),
  table("stco", 3, MDAT_CONTENT, MDAT_CONTENT + 5, MDAT_CONTENT + 8),
);
const audio = track(
  // вторая версия: даты по 8 байт, номер дорожки дальше
  box("tkhd", 1, 0, 0, 0, ...[0, 0, 0, 0, 2].flatMap(u32)),
  // все кадры одного размера: он записан один раз
  table("stsz", 1, 2),
  table("stsc", 1, 1, 2, 1),
  table("co64", 1, 0, MDAT_CONTENT + 3),
);

async function framesOf(bytes: number[], trackId = 1): Promise<number[][]> {
  const places: FramePlace[] = [];
  const file = new Blob([new Uint8Array(bytes)]);
  for await (const place of mp4Frames(file, trackId)) places.push(place);
  return places.map(({ offset, size }) => bytes.slice(offset, offset + size));
}

describe("места кадров в MP4", () => {
  it("раскладывает куски на кадры, каждой дорожке свои", async () => {
    const film = [...start, ...box("moov", ...video, ...audio)];
    expect(await framesOf(film, 1)).toEqual([[1, 2], [3], [4, 5, 6], [7]]);
    expect(await framesOf(film, 2)).toEqual([[50], [51]]);
  });

  it.each([
    ["нет оглавления", start],
    ["мусор вместо коробки", new Array<number>(40).fill(0)],
    ["нет такой дорожки", [...start, ...box("moov", ...audio)]],
    ["записан по частям", box("moov", ...video, ...box("mvex"))],
  ])("честно отказывается: %s", async (_, film) => {
    await expect(framesOf(film)).rejects.toThrow(UnknownLayout);
  });
});
