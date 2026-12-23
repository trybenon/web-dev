/**
 * Склейку проверяем чужими глазами: собираем настоящий MKV или MP4, делаем
 * из него склейку и читаем её библиотекой Mediabunny, как обычный MP4.
 */
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MkvOutputFormat,
  Mp4OutputFormat,
  Output,
  type OutputFormat,
} from "mediabunny";
import { describe, expect, it } from "vitest";
import { joinFilm, linkedFilm } from "./film-parts";
import type { FramePlace } from "./frame-place";
import { linkFrames } from "./linked-mp4";
import { mkvFrames } from "./mkv-frames";
import { mp4Frames } from "./mp4-frames";
import { spreadAudio } from "./spread-audio";

const FPS = 25;
const FRAMES = 60;
/** У каждого кадра свой размер и содержимое: перепутать не получится. */
const frame = (i: number) =>
  new Uint8Array(300 + ((i * 7919) % 5000)).fill(i + 1);
const sound = (i: number) => new Uint8Array(80 + (i % 9)).fill(200 - i);

async function makeFile(
  format: OutputFormat,
  videoData: (i: number) => Uint8Array,
  audioData: (i: number) => Uint8Array = sound,
): Promise<Uint8Array<ArrayBuffer>> {
  const target = new BufferTarget();
  const output = new Output({ format, target });
  const video = new EncodedVideoPacketSource("vp9");
  const audio = new EncodedAudioPacketSource("opus");
  output.addVideoTrack(video);
  output.addAudioTrack(audio);
  await output.start();
  for (let i = 0; i < FRAMES; i++) {
    await video.add(
      new EncodedPacket(
        videoData(i),
        i % 20 === 0 ? "key" : "delta",
        i / FPS,
        1 / FPS,
      ),
      {
        decoderConfig: {
          codec: "vp09.00.10.08",
          codedWidth: 320,
          codedHeight: 180,
        },
      },
    );
    await audio.add(new EncodedPacket(audioData(i), "key", i / FPS, 1 / FPS), {
      decoderConfig: {
        codec: "opus",
        numberOfChannels: 2,
        sampleRate: 48_000,
      },
    });
  }
  await output.finalize();
  return new Uint8Array(target.buffer!);
}

async function readBack(file: Blob) {
  const input = new Input({
    source: new BlobSource(file),
    formats: ALL_FORMATS,
  });
  const packetsOf = async (
    track: ConstructorParameters<typeof EncodedPacketSink>[0] | null,
  ) => {
    const packets: EncodedPacket[] = [];
    for await (const packet of new EncodedPacketSink(track!).packets()) {
      packets.push(packet);
    }
    return packets;
  };
  return {
    video: await packetsOf(await input.getPrimaryVideoTrack()),
    audio: await packetsOf(await input.getPrimaryAudioTrack()),
  };
}

describe("звук рядом с видео", () => {
  async function spread() {
    const film = new Blob([await makeFile(new MkvOutputFormat(), frame)]);
    const places: FramePlace[] = [];
    for await (const place of mkvFrames(film, 1)) places.push(place);
    const audio = await makeFile(
      new Mp4OutputFormat({ fastStart: false }),
      () => new Uint8Array(1),
    );
    const parts = spreadAudio(
      {
        head: linkFrames(audio, { video: places }, film.size),
        audio,
        tail: new Uint8Array(),
        pieces: [],
      },
      film.size,
    );
    return { film, parts };
  }

  it("кадры и звук те же, фильм разрезан между кадрами", async () => {
    const { film, parts } = await spread();
    const { video, audio } = await readBack(joinFilm(linkedFilm(parts, film)));
    const all = Array.from({ length: FRAMES }, (_, i) => i);
    expect(video.map((packet) => packet.data)).toEqual(all.map(frame));
    expect(audio.map((packet) => packet.data)).toEqual(all.map(sound));
  });

  it("куски чередуются, и фильм уложен весь, по порядку и один раз", async () => {
    const { film, parts } = await spread();
    const names = parts.pieces.map(([name]) => name);
    // 60 кадров по 25 в секунду — это 2,4 секунды: три порции звука
    expect(names.filter((name) => name === "audio")).toHaveLength(3);
    expect(names[0]).toBe("head");
    let done = 0;
    for (const [name, start, end] of parts.pieces) {
      if (name !== "film") continue;
      expect(start).toBe(done);
      done = end;
    }
    expect(done).toBe(film.size);
  });
});

describe("MP4-склейка", () => {
  it.each([
    ["MKV", new MkvOutputFormat(), mkvFrames],
    [
      "MP4 с оглавлением в начале",
      new Mp4OutputFormat({ fastStart: "in-memory" }),
      mp4Frames,
    ],
    [
      "MP4 с оглавлением в конце",
      new Mp4OutputFormat({ fastStart: false }),
      mp4Frames,
    ],
  ])("%s: те же кадры из исходника и новый звук", async (_, format, read) => {
    const film = new Blob([await makeFile(format, frame)]);
    const places: FramePlace[] = [];
    for await (const place of read(film, 1)) places.push(place);
    expect(places).toHaveLength(FRAMES);

    // заготовка: вместо кадров по одному байту
    const mp4 = await makeFile(
      new Mp4OutputFormat({ fastStart: false }),
      () => new Uint8Array(1),
    );
    const head = linkFrames(mp4, { video: places }, film.size);
    const { video, audio } = await readBack(new Blob([head, mp4, film]));

    expect(video).toHaveLength(FRAMES);
    video.forEach((packet, i) => {
      expect(packet.data).toEqual(frame(i));
      expect(packet.timestamp).toBeCloseTo(i / FPS);
      expect(packet.type).toBe(i % 20 === 0 ? "key" : "delta");
    });
    expect(audio.map((packet) => packet.data)).toEqual(
      Array.from({ length: FRAMES }, (_, i) => sound(i)),
    );
  });

  it("звук тоже может остаться в исходнике", async () => {
    const film = new Blob([await makeFile(new MkvOutputFormat(), frame)]);
    const placesOf = async (track: number) => {
      const places: FramePlace[] = [];
      for await (const place of mkvFrames(film, track)) places.push(place);
      return places;
    };
    const mp4 = await makeFile(
      new Mp4OutputFormat({ fastStart: false }),
      () => new Uint8Array(1),
      () => new Uint8Array(1),
    );
    const frames = { video: await placesOf(1), audio: await placesOf(2) };
    const head = linkFrames(mp4, frames, film.size);
    const { video, audio } = await readBack(new Blob([head, mp4, film]));
    const all = Array.from({ length: FRAMES }, (_, i) => i);
    expect(video.map((packet) => packet.data)).toEqual(all.map(frame));
    expect(audio.map((packet) => packet.data)).toEqual(all.map(sound));
  });

  it("адреса больше 4 ГБ не обрезаются", async () => {
    const mp4 = await makeFile(
      new Mp4OutputFormat({ fastStart: false }),
      () => new Uint8Array(1),
    );
    const far = 40_000_000_000;
    const places = Array.from({ length: FRAMES }, (_, i) => ({
      offset: far + i * 100,
      size: 100,
    }));
    const head = linkFrames(mp4, { video: places }, far + FRAMES * 100);
    const view = new DataView(head.buffer);
    const at = new TextDecoder("latin1").decode(head).indexOf("co64");
    expect(Number(view.getBigUint64(at + 12))).toBe(
      head.length + mp4.length + far,
    );
  });

  it("на чужие байты отвечает ошибкой, а не зависает", () => {
    expect(() => linkFrames(new Uint8Array(16), { video: [] }, 0)).toThrow(
      "MP4",
    );
  });
});
