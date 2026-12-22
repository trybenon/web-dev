import { describe, expect, it } from "vitest";
import { UnknownLayout, type FramePlace } from "./frame-place";
import { mkvFrames } from "./mkv-frames";

/** Элемент MKV: номер, размер в одном байте, содержимое. */
const element = (id: number[], ...content: number[]) => [
  ...id,
  0x80 | content.length,
  ...content,
];
const SEGMENT = [0x18, 0x53, 0x80, 0x67];
const CLUSTER = [0x1f, 0x43, 0xb6, 0x75];
/** Такой размер пишут, когда он ещё неизвестен: при записи трансляции. */
const UNKNOWN_SIZE = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];

const block = (track: number, flags: number, ...frame: number[]) =>
  element([0xa3], 0x80 | track, 0, 0, flags, ...frame);

async function framesOf(bytes: number[], track = 1): Promise<FramePlace[]> {
  const places: FramePlace[] = [];
  for await (const place of mkvFrames(
    new Blob([new Uint8Array(bytes)]),
    track,
  )) {
    places.push(place);
  }
  return places;
}

const read = (bytes: number[], { offset, size }: FramePlace) =>
  bytes.slice(offset, offset + size);

describe("места кадров в MKV", () => {
  it("находит кадры своей дорожки и пропускает остальное", async () => {
    const blockGroup = element(
      [0xa0],
      ...element([0xa1], 0x81, 0, 0, 0, 7, 8, 9),
      ...element([0x9b], 40),
    );
    const bytes = [
      ...element([0x1a, 0x45, 0xdf, 0xa3], 1, 2, 3),
      ...element(
        SEGMENT,
        ...element([0xec], 0, 0),
        ...element(
          CLUSTER,
          ...element([0xe7], 0),
          ...block(1, 0x80, 1, 2),
          ...block(2, 0x80, 50, 51, 52),
          ...blockGroup,
        ),
      ),
    ];
    const places = await framesOf(bytes);
    expect(places.map((place) => read(bytes, place))).toEqual([
      [1, 2],
      [7, 8, 9],
    ]);
    const other = await framesOf(bytes, 2);
    expect(other.map((place) => read(bytes, place))).toEqual([[50, 51, 52]]);
  });

  it("читает запись трансляции, где размеры Segment и Cluster неизвестны", async () => {
    const bytes = [
      ...SEGMENT,
      ...UNKNOWN_SIZE,
      ...CLUSTER,
      ...UNKNOWN_SIZE,
      ...block(1, 0, 1),
      ...CLUSTER,
      ...UNKNOWN_SIZE,
      ...block(1, 0, 2, 3),
    ];
    const places = await framesOf(bytes);
    expect(places.map((place) => read(bytes, place))).toEqual([[1], [2, 3]]);
  });

  it.each([
    ["мусор вместо элемента", [0, 0, 0, 0]],
    ["обрыв посреди заголовка", [...SEGMENT, 0x80, 0x1a, 0x45]],
    ["кадры склеены в блок", block(1, 0x02, 1, 2)],
    ["размер обычного элемента неизвестен", [0xec, 0xff]],
  ])("честно отказывается: %s", async (_, bytes) => {
    await expect(framesOf(bytes)).rejects.toThrow(UnknownLayout);
  });
});
