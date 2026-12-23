import { expect, it } from "vitest";
import craFilm from "../../../e2e/fixtures/hevc-cra.mp4?inline";
import { readFileInfo } from "./read-file-info";

it("возвращает null, если файл пустой и его описание прочитать нельзя", async () => {
  const emptyFile = new Blob([]);

  const result = await readFileInfo(emptyFile);

  expect(result).toBeNull();
});

it("узнаёт длительность и опорные кадры CRA, не открывая фильм в плеере", async () => {
  const film = await (await fetch(craFilm)).blob();
  expect(await readFileInfo(film)).toMatchObject({
    container: "mp4",
    durationMs: 5_999,
    cra: true,
  });
});
