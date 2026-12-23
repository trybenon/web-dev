/**
 * Статус участника для интерфейса: что подписать в списке и нужно ли
 * его подождать.
 */
import type { PeerView, RoomView, SourceView } from "../sync";

export type PeerStatusKind =
  | "reconnecting"
  | "failed"
  | "seeking"
  | "loading"
  | "behind"
  | "catching_up"
  | "ready";

export interface PeerStatus {
  kind: PeerStatusKind;
  label: string;
}

/** С какого отставания, мс, пишем «Отстаёт на N с». */
const BEHIND_FROM_MS = 1_000;

/**
 * null — подписывать нечего: отчёта ещё нет или у участника нет файла.
 * Порядок проверок — от важного к обычному: обрыв связи и отказ
 * синхронизации важнее того, что плеер сейчас грузится.
 */
export function peerStatus(peer: PeerView): PeerStatus | null {
  if (peer.connection === "reconnecting") {
    return { kind: "reconnecting", label: "Переподключается" };
  }
  const presence = peer.presence;
  if (!presence?.hasSource) return null;

  if (presence.health === "failed") {
    return { kind: "failed", label: "Не удалось синхронизироваться" };
  }
  if (presence.playerState === "seeking") {
    return { kind: "seeking", label: "Синхронизация" };
  }
  if (presence.playerState === "buffering" || presence.readyState < 3) {
    return { kind: "loading", label: "Загружается" };
  }
  const delay = presence.deviationMs;
  if (delay !== null && delay >= BEHIND_FROM_MS) {
    return {
      kind: "behind",
      label: `Отстаёт на ${Math.round(delay / 1000)} с`,
    };
  }
  if (presence.health === "catching_up") {
    return { kind: "catching_up", label: "Догоняет" };
  }
  return { kind: "ready", label: "Готов" };
}

/**
 * Кого из других участников стоит подождать: грузится, отстал, сдался или
 * застрял в перемотке. Обычная перемотка сразу ставит плеер на место комнаты,
 * поэтому отставание растёт, только если она не заканчивается.
 * Тех, чей файл точно не совпал с общим, «Подождать» не дождётся: барьер их
 * пропускает (room.ts, holds). Кто ещё не сверил файл — ждём: у новичка
 * видео уже грузится, а сверка придёт только вместе с метаданными.
 */
export function laggingPeers(room: RoomView, source?: SourceView): PeerView[] {
  const mismatched = (peerId: string) =>
    !!source?.source &&
    source.checks.some((check) => check.peerId === peerId && !check.ok);
  return room.peers.filter((peer) => {
    if (peer.peerId === room.you || mismatched(peer.peerId)) return false;
    const kind = peerStatus(peer)?.kind;
    if (kind === "seeking") {
      return (peer.presence?.deviationMs ?? 0) >= BEHIND_FROM_MS;
    }
    return kind === "loading" || kind === "behind" || kind === "failed";
  });
}
