import { expect, it } from "vitest";
import { readFileInfo } from "./read-file-info";

it("возвращает null, если файл пустой и его описание прочитать нельзя", async () => {
  const emptyFile = new Blob([]);

  const result = await readFileInfo(emptyFile);

  expect(result).toBeNull();
});
