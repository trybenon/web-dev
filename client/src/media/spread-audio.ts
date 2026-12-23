/**
 * Раскладывает новый звук рядом с видео того же времени:
 *
 *   оглавление │ звук 0–1 с │ кусок фильма │ звук 1–2 с │ кусок фильма │ …
 *
 * Firefox читает файл одним потоком. Если весь звук лежит в начале файла,
 * а видео в середине, он бегает туда-обратно и на каждый шаг открывает новый
 * запрос. Со звуком под боком он просто читает подряд.
 */
import type { LinkedParts, Piece } from "./film-parts";
import { MDAT_HEADER_BYTES } from "./linked-mp4";
import {
  childrenOf,
  findBox,
  readBoxes,
  readOffsets,
  viewOf,
  type Box,
} from "./mp4-boxes";

const STEP_SECONDS = 1;

/** stts: сколько длится каждый кадр → когда он начинается, в секундах. */
function readTimes(tables: Box[], timescale: number): number[] {
  const view = viewOf(findBox(tables, "stts").bytes);
  const times: number[] = [];
  let time = 0;
  for (let i = 0; i < view.getUint32(12); i++) {
    const count = view.getUint32(16 + i * 8);
    const duration = view.getUint32(20 + i * 8);
    for (let j = 0; j < count; j++) {
      times.push(time / timescale);
      time += duration;
    }
  }
  return times;
}

/** stsz: размер каждого кадра. */
function readSizes(tables: Box[]): number[] {
  const view = viewOf(findBox(tables, "stsz").bytes);
  const common = view.getUint32(12);
  return Array.from(
    { length: view.getUint32(16) },
    (_, i) => common || view.getUint32(20 + i * 4),
  );
}

/** stsc: сколько кадров в каждом куске. Записи вида «с какого куска, сколько». */
function readChunkLengths(tables: Box[], chunks: number): number[] {
  const view = viewOf(findBox(tables, "stsc").bytes);
  const entries = view.getUint32(12);
  const lengths: number[] = [];
  for (let i = 0; i < entries; i++) {
    const next = i + 1 < entries ? view.getUint32(28 + i * 12) : chunks + 1;
    while (lengths.length < next - 1) {
      lengths.push(view.getUint32(20 + i * 12));
    }
  }
  return lengths;
}

function openTrack(track: Box) {
  const mdia = childrenOf(findBox(childrenOf(track), "mdia"));
  const mdhd = viewOf(findBox(mdia, "mdhd").bytes);
  // в первой версии коробки даты по 8 байт, а не по 4
  const timescale = mdhd.getUint32(mdhd.getUint8(8) === 1 ? 28 : 20);
  const minf = childrenOf(findBox(mdia, "minf"));
  const tables = childrenOf(findBox(minf, "stbl"));
  const co64 = findBox(tables, "co64");
  const offsets = readOffsets(co64);
  return {
    isVideo: minf.some((box) => box.type === "vmhd"),
    times: readTimes(tables, timescale),
    sizes: readSizes(tables),
    offsets,
    chunkLengths: readChunkLengths(tables, offsets.length),
    /** Адреса правим на месте: таблица от этого не растёт. */
    move(chunk: number, offset: number) {
      viewOf(co64.bytes).setBigUint64(16 + chunk * 8, BigInt(offset));
    },
  };
}

/** @param filmBytes размер исходного фильма */
export function spreadAudio(
  linked: LinkedParts,
  filmBytes: number,
): LinkedParts {
  const head = linked.head.slice();
  const mdatAt = head.length - MDAT_HEADER_BYTES;
  const moov = findBox(readBoxes(head.subarray(0, mdatAt)), "moov");
  const tracks = childrenOf(moov)
    .filter((box) => box.type === "trak")
    .map(openTrack);
  const video = tracks.find((track) => track.isVideo)!;
  const sound = tracks.find((track) => !track.isVideo)!;

  const filmAt = head.length + linked.audio.length;
  const frames = video.offsets.map((offset, i) => ({
    start: offset - filmAt,
    end: offset - filmAt + video.sizes[i]!,
    time: video.times[i]!,
  }));

  let sample = 0;
  const chunks = sound.offsets.map((offset, i) => {
    const first = sample;
    sample += sound.chunkLengths[i]!;
    const size = sound.sizes
      .slice(first, sample)
      .reduce((sum, bytes) => sum + bytes, 0);
    return { start: offset - head.length, size, time: sound.times[first]! };
  });

  // разрезать фильм можно только там, где ни один кадр не попадёт под нож:
  // раньше разреза кончились все прошлые кадры, а будущие начнутся позже
  const nextStart: number[] = Array(frames.length);
  let nearest = filmBytes;
  for (let i = frames.length - 1; i >= 0; i--) {
    nearest = Math.min(nearest, frames[i]!.start);
    nextStart[i] = nearest;
  }

  const audio = new Uint8Array(
    chunks.reduce((sum, chunk) => sum + chunk.size, 0),
  );
  const pieces: Piece[] = [["head", 0, head.length]];
  let audioAt = 0;
  let filmDone = 0;
  let chunk = 0;

  /** Положить звук до секунды until в то место, где фильм разрезан. */
  const putAudio = (cut: number, until: number) => {
    const from = audioAt;
    while (chunk < chunks.length && chunks[chunk]!.time < until) {
      const { start, size } = chunks[chunk]!;
      audio.set(linked.audio.subarray(start, start + size), audioAt);
      sound.move(chunk, head.length + cut + audioAt);
      audioAt += size;
      chunk++;
    }
    if (audioAt === from) return;
    if (cut > filmDone) pieces.push(["film", filmDone, cut]);
    pieces.push(["audio", from, audioAt]);
    filmDone = cut;
  };

  let lastCut = -Infinity;
  let passed = 0;
  frames.forEach((frame, i) => {
    const cut = nextStart[i]!;
    if (frame.time - lastCut >= STEP_SECONDS && passed <= cut) {
      putAudio(cut, frame.time + STEP_SECONDS);
      lastCut = frame.time;
    }
    video.move(i, head.length + frame.start + audioAt);
    passed = Math.max(passed, frame.end);
  });
  putAudio(filmBytes, Infinity);
  if (filmDone < filmBytes) pieces.push(["film", filmDone, filmBytes]);

  viewOf(head).setBigUint64(
    mdatAt + 8,
    BigInt(MDAT_HEADER_BYTES + audio.length + filmBytes),
  );
  return { head, audio, tail: linked.tail, pieces };
}
