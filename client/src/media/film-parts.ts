/**
 * Склейка — это файл, собранный из кусков: новое оглавление, новый звук
 * и исходный фильм. Фильм мы не читаем и не копируем, храним только, какие
 * его байты и в каком порядке идут в новом файле.
 */

/** Из чего собираем: оглавление, новый звук, сам фильм, кадры пробника. */
export type PartName = "head" | "audio" | "film" | "tail";

/** Байты с start до end (не включая) из этой части. */
export type Piece = [part: PartName, start: number, end: number];

/** Что делает воркер. Самого фильма здесь нет: он остаётся файлом. */
export interface LinkedParts {
  head: Uint8Array<ArrayBuffer>;
  audio: Uint8Array<ArrayBuffer>;
  /** Кадры пробника. У целого фильма пусто. */
  tail: Uint8Array<ArrayBuffer>;
  pieces: Piece[];
}

/** Склейка, готовая к чтению. */
export interface LinkedFilm {
  blobs: Record<PartName, Blob>;
  pieces: Piece[];
}

export function linkedFilm(parts: LinkedParts, film: Blob): LinkedFilm {
  const { pieces, head, audio, tail } = parts;
  return {
    blobs: {
      head: new Blob([head]),
      audio: new Blob([audio]),
      film,
      tail: new Blob([tail]),
    },
    pieces,
  };
}

/** Один Blob из всех кусков. Браузер хранит в нём только ссылки. */
export function joinFilm({ blobs, pieces }: LinkedFilm): Blob {
  const parts = pieces.map(([name, start, end]) => {
    const blob = blobs[name];
    return end - start === blob.size ? blob : blob.slice(start, end);
  });
  return new Blob(parts, { type: "video/mp4" });
}

/** Читает склейку как обычный файл: с любого места и сколько попросят. */
export class FilmReader {
  readonly size: number;
  /** Место каждого куска в общем файле: с at до end. */
  private readonly parts: { blob: Blob; shift: number; end: number }[];

  constructor({ blobs, pieces }: LinkedFilm) {
    let size = 0;
    this.parts = pieces.map(([name, start, end]) => {
      const shift = start - size;
      size += end - start;
      return { blob: blobs[name], shift, end: size };
    });
    this.size = size;
  }

  async read(start: number, end: number): Promise<ArrayBuffer> {
    const slices: Promise<ArrayBuffer>[] = [];
    let position = start;
    for (let i = this.partAt(start); position < end; i++) {
      const { blob, shift, end: partEnd } = this.parts[i]!;
      const next = Math.min(end, partEnd);
      slices.push(blob.slice(position + shift, next + shift).arrayBuffer());
      position = next;
    }
    const bytes = new Uint8Array(end - start);
    let at = 0;
    for (const slice of await Promise.all(slices)) {
      bytes.set(new Uint8Array(slice), at);
      at += slice.byteLength;
    }
    return bytes.buffer;
  }

  /** Номер куска, в котором лежит этот байт. Кусков тысячи, ищем пополам. */
  private partAt(position: number): number {
    let low = 0;
    let high = this.parts.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.parts[middle]!.end > position) high = middle;
      else low = middle + 1;
    }
    return low;
  }
}
