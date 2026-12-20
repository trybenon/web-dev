import { defineStore } from "pinia";
import { onScopeDispose, shallowRef, watch } from "vue";
import type { Room } from "livekit-client";
import { SyncRequestError, type SyncError } from "../sync";
import { useRoomStore } from "../useRoomStore";

export type MediaStatus =
  "off" | "connecting" | "ready" | "reconnecting" | "failed";

export const useMediaConnection = defineStore("media", () => {
  const roomStore = useRoomStore();
  const status = shallowRef<MediaStatus>("off");
  const error = shallowRef<SyncError | null>(null);
  const room = shallowRef<Room | null>(null);
  /** Номер попытки: ответы и события прошлых попыток пропускаем. */
  let attempt = 0;

  function release(): void {
    const current = room.value;
    room.value = null;
    void current?.disconnect();
  }

  function fail(cause: unknown): void {
    attempt += 1;
    release();
    status.value = "failed";
    error.value =
      cause instanceof SyncRequestError
        ? { code: cause.code, message: cause.message }
        : {
            code: "media_unavailable",
            message: cause instanceof Error ? cause.message : String(cause),
          };
  }

  function listen(
    next: Room,
    current: number,
    { ConnectionState, RoomEvent }: typeof import("livekit-client"),
  ): void {
    next.on(RoomEvent.ConnectionStateChanged, (state) => {
      if (current !== attempt) return;
      if (
        state === ConnectionState.Reconnecting ||
        state === ConnectionState.SignalReconnecting
      ) {
        status.value = "reconnecting";
      } else if (state === ConnectionState.Connected) {
        status.value = "ready";
      }
    });
    next.on(RoomEvent.Disconnected, (reason) => {
      // свой disconnect() уже сменил номер попытки — сюда не попадём
      if (current !== attempt) return;
      fail(new Error(`LiveKit отключил нас: ${reason ?? "без причины"}`));
    });
  }

  async function connect(): Promise<void> {
    release();
    const current = ++attempt;
    status.value = "connecting";
    error.value = null;
    try {
      // livekit-client большой: грузим отдельным файлом и только после входа
      const [credentials, livekit] = await Promise.all([
        roomStore.requestMediaToken(),
        import("livekit-client"),
      ]);
      if (current !== attempt) return; // пока ждали, вышли или начали заново
      const next = new livekit.Room();
      listen(next, current, livekit);
      room.value = next;
      await next.connect(credentials.serverUrl, credentials.token);
      if (current === attempt) status.value = "ready";
    } catch (cause) {
      if (current === attempt) fail(cause);
    }
  }

  function disconnect(): void {
    attempt += 1;
    release();
    status.value = "off";
    error.value = null;
  }

  watch(
    () => {
      const current = roomStore.room;
      return current ? `${current.roomId}/${current.you}` : null;
    },
    (key) => {
      if (key) void connect();
      else disconnect();
    },
    { immediate: true },
  );

  onScopeDispose(disconnect);

  return { status, error, room, connect, disconnect };
});
