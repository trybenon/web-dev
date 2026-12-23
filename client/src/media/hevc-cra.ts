/**
 * CRA — опорный кадр HEVC, за которым идут кадры со ссылками назад.
 * Так по умолчанию кодирует x265. Firefox на Mac с версии 154 не считает его
 * опорным: после перемотки ищет другой до самого конца файла, и видео стоит.
 * Смена контейнера не помогает. Исправлено в 164 (bugzilla 2065822).
 */
const CRA = 21;
/** Типы 0–31 — сами кадры, дальше идут параметры и подсказки. */
const LAST_SLICE_TYPE = 31;

/** Кадр в том виде, в каком лежит в MKV и MP4: перед каждой частью её длина. */
export function isCra(frame: Uint8Array, lengthSize: number): boolean {
  let at = 0;
  while (at + lengthSize < frame.length) {
    let size = 0;
    for (let i = 0; i < lengthSize; i++) size = size * 256 + frame[at + i]!;
    const type = (frame[at + lengthSize]! >> 1) & 0x3f;
    if (type <= LAST_SLICE_TYPE) return type === CRA;
    at += lengthSize + size;
  }
  return false;
}

export function losesCra(userAgent: string): boolean {
  const version = Number(/Firefox\/(\d+)/.exec(userAgent)?.[1]);
  return userAgent.includes("Macintosh") && version >= 154 && version < 164;
}
