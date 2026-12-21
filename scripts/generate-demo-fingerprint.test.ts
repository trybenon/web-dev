import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { FingerprintSchema } from "@watch-together/shared";
import { fingerprintFile } from "../client/src/media/fingerprint";
import { generateDemoFingerprint } from "./generate-demo-fingerprint.mts";

it("generates the same demo fingerprint as the browser implementation", async () => {
  const bytes = await readFile(
    new URL("../client/public/media/demo.webm", import.meta.url),
  );
  const generated = JSON.parse(
    await readFile(
      new URL("../client/src/media/demo-fingerprint.json", import.meta.url),
      "utf8",
    ),
  );
  expect(FingerprintSchema.parse(generated)).toEqual(
    await fingerprintFile(new Blob([bytes])),
  );
});

it("regenerates JSON after replacement and leaves unchanged output untouched", async () => {
  const directory = await mkdtemp(join(tmpdir(), "demo-fingerprint-"));
  try {
    const input = join(directory, "demo.webm"),
      output = join(directory, "demo.json");
    await writeFile(input, "first");
    const first = await generateDemoFingerprint(input, output);
    const before = await stat(output);
    expect(await generateDemoFingerprint(input, output)).toEqual(first);
    expect((await stat(output)).mtimeMs).toBe(before.mtimeMs);
    await writeFile(input, "second copy");
    const second = await generateDemoFingerprint(input, output);
    expect(second).toEqual(await fingerprintFile(new Blob(["second copy"])));
    expect(second).not.toEqual(first);
    expect(JSON.parse(await readFile(output, "utf8"))).toEqual(second);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
