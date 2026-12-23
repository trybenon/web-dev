import { defineStore } from "pinia";
import { computed, onScopeDispose, shallowRef } from "vue";
import type { SourceOffer } from "@watch-together/shared";
import {
  createPlayerBridge,
  createSyncClient,
  positionAt,
  type RoomSession,
  type SyncError,
} from "./sync";
import { rememberSession } from "./room-session";

export const useRoomStore = defineStore("room", () => {
  const client = createSyncClient();
  const state = shallowRef(client.getState());
  const error = shallowRef<SyncError | null>(null);

  const unsubscribeState = client.subscribe((nextState) => {
    state.value = nextState;
  });

  const unsubscribeError = client.onError((nextError) => {
    error.value = nextError;
  });

  const unsubscribeSession = client.onSession(rememberSession);

  const room = computed(() => state.value.room);
  const connection = computed(() => state.value.connection);

  function createRoom(name: string): void {
    error.value = null;
    client.createRoom(name.trim());
  }

  function joinRoom(roomId: string, name: string): void {
    error.value = null;
    client.joinRoom(roomId, name.trim());
  }
  /** После перезагрузки страницы: на то же место, тем же участником. */
  function returnToRoom({ roomId, name, token }: RoomSession): void {
    error.value = null;
    client.joinRoom(roomId, name, token);
  }
  function leaveRoom(): void {
    error.value = null;
    // не ждём воркер: F5 сразу после выхода не должен вернуть в комнату
    rememberSession(null);
    client.leaveRoom();
  }

  function attachPlayer(
    video: HTMLVideoElement,
    onBlocked: (blocked: boolean) => void,
  ) {
    return createPlayerBridge(client, video, onBlocked);
  }

  function play(): void {
    client.play();
  }

  function pause(): void {
    client.pause();
  }

  function seek(positionMs: number): void {
    client.seek(positionMs);
  }
  function waitForPeers() {
    client.waitForPeers();
  }
  function resync() {
    client.resync();
  }
  function seekBy(deltaMs: number, durationMs: number): void {
    const playback = state.value.playback;
    const end = state.value.source.source?.durationMs ?? durationMs;
    if (!playback || end <= 0) return;

    const currentMs = positionAt(playback, client.serverNow());
    const targetMs = Math.min(end, Math.max(0, currentMs + deltaMs));
    seek(Math.round(targetMs));
  }

  function serverNow(): number {
    return client.serverNow();
  }
  /** Пропуск в LiveKit: его берёт стор подключения livekit/connection.ts. */
  function requestMediaToken() {
    return client.requestMediaToken();
  }

  function proposeSource(
    offer: SourceOffer,
    expectedSourceRev?: number | null,
  ): void {
    if (!room.value || connection.value !== "online") return;
    error.value = null;
    client.proposeSource(offer, expectedSourceRev);
  }

  function reportSourceMatch(sourceRev: number, ok: boolean | null): void {
    if (!room.value || connection.value !== "online") return;
    client.reportSourceMatch(sourceRev, ok);
  }

  onScopeDispose(() => {
    unsubscribeState();
    unsubscribeError();
    unsubscribeSession();
    client.dispose();
  });

  return {
    state,
    room,
    connection,
    error,
    createRoom,
    joinRoom,
    returnToRoom,
    leaveRoom,
    attachPlayer,
    play,
    pause,
    seek,
    waitForPeers,
    resync,
    seekBy,
    serverNow,
    proposeSource,
    reportSourceMatch,
    requestMediaToken,
  };
});
