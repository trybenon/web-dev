import { createHash } from "node:crypto";
import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Fingerprint } from "../shared/src/protocol/source.ts";

const demoFile = new URL("../client/public/media/demo.webm", import.meta.url);
const jsonFile = new URL(
  "../client/src/media/demo-fingerprint.json",
  import.meta.url,
);

/** Схема v1; соответствие браузерному fingerprintFile проверяется тестом. */
export async function generateDemoFingerprint(
  input: string | URL = demoFile,
  output: string | URL = jsonFile,
): Promise<Fingerprint> {
  const file = await open(input, "r");
  let fingerprint: Fingerprint;
  try {
    const { size } = await file.stat();
    const sampleBytes = 1_048_576;
    const length = Math.min(size, sampleBytes);
    const lastStart = size - length;
    const samples: string[] = [];
    for (const start of [0, Math.floor(lastStart / 2), lastStart]) {
      const bytes = Buffer.alloc(length);
      let offset = 0;
      while (offset < length) {
        const { bytesRead } = await file.read(
          bytes,
          offset,
          length - offset,
          start + offset,
        );
        if (bytesRead === 0)
          throw new Error("Демо изменилось во время вычисления отпечатка");
        offset += bytesRead;
      }
      samples.push(createHash("sha256").update(bytes).digest("hex"));
    }
    fingerprint = { v: 1, sizeBytes: size, sampleBytes, samples };
  } finally {
    await file.close();
  }
  const content = `${JSON.stringify(fingerprint, null, 2)}\n`;
  const previous = await readFile(output, "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    },
  );
  if (previous !== content) {
    await mkdir(
      dirname(typeof output === "string" ? output : fileURLToPath(output)),
      { recursive: true },
    );
    await writeFile(output, content);
  }
  return fingerprint;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  await generateDemoFingerprint();
}
