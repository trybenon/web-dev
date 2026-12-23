import { describe, expect, it } from "vitest";
import {
  FilmReader,
  joinFilm,
  linkedFilm,
  type LinkedParts,
} from "./film-parts";

const bytes = (text: string) => new TextEncoder().encode(text);
const film = new Blob(["abcdefghij"]);
const parts: LinkedParts = {
  head: bytes("<H>"),
  audio: bytes("123456"),
  tail: bytes(""),
  pieces: [
    ["head", 0, 3],
    ["audio", 0, 2],
    ["film", 0, 4],
    ["audio", 2, 6],
    ["film", 4, 10],
    ["tail", 0, 0],
  ],
};
const WHOLE = "<H>12abcd3456efghij";

describe("склейка из кусков", () => {
  it("Blob собран в нужном порядке и назван MP4", async () => {
    const joined = joinFilm(linkedFilm(parts, film));
    expect(await joined.text()).toBe(WHOLE);
    expect(joined.type).toBe("video/mp4");
  });

  it("читается с любого места и любой длины, как цельный файл", async () => {
    const reader = new FilmReader(linkedFilm(parts, film));
    expect(reader.size).toBe(WHOLE.length);
    for (let start = 0; start <= WHOLE.length; start++) {
      for (let end = start; end <= WHOLE.length; end++) {
        const read = await reader.read(start, end);
        expect(new TextDecoder().decode(read)).toBe(WHOLE.slice(start, end));
      }
    }
  });
});
