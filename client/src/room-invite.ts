const inviteStateKey = "watchTogetherInviteRoom";

export function readRoomInvitation(): string | null {
  const fromUrl = new URLSearchParams(window.location.search).get("room");
  if (fromUrl !== null) return fromUrl;

  const saved: unknown = window.history.state?.[inviteStateKey];
  return typeof saved === "string" ? saved : null;
}

export function rememberRoomInvitation(roomId: string | null): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("room");
  window.history.replaceState(
    { ...window.history.state, [inviteStateKey]: roomId },
    "",
    url,
  );
}

export function captureRoomInvitation(): void {
  const roomId = new URLSearchParams(window.location.search).get("room");
  if (roomId === null) return;

  try {
    rememberRoomInvitation(roomId);
  } catch {
    // Форма всё ещё прочтёт приглашение из URL, а Метрика не запустится.
  }
}
