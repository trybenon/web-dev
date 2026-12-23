import { expect, it } from "vitest";
import { isCra, losesCra } from "./hevc-cra";

/** Части кадра: длина в четырёх байтах, потом тип в битах 1–6. */
const frame = (...types: number[]) =>
  new Uint8Array(types.flatMap((type) => [0, 0, 0, 3, type << 1, 1, 0]));

it.each([
  ["CRA после параметров и подсказки", frame(32, 33, 34, 39, 21), true],
  ["обычный опорный кадр IDR", frame(32, 33, 34, 19), false],
  ["промежуточный кадр", frame(1), false],
  ["одни параметры", frame(32, 33), false],
  ["пусто", new Uint8Array(), false],
])("%s", (_, bytes, expected) => {
  expect(isCra(bytes, 4)).toBe(expected);
});

const firefox = (system: string, version: number) =>
  `Mozilla/5.0 (${system}; rv:${version}.0) Gecko/20100101 Firefox/${version}.0`;
const MAC = "Macintosh; Intel Mac OS X 10.15";

it.each([
  [firefox(MAC, 162), true],
  [firefox(MAC, 153), false],
  [firefox(MAC, 164), false],
  [firefox("X11; Linux x86_64", 162), false],
  [
    `Mozilla/5.0 (${MAC}) AppleWebKit/605.1.15 Version/18.6 Safari/605.1.15`,
    false,
  ],
])("%s → %s", (userAgent, expected) => {
  expect(losesCra(userAgent)).toBe(expected);
});
