// @vitest-environment jsdom

import { createPinia, disposePinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import {
  ConnectionState,
  DisconnectReason,
  Room,
  RoomEvent,
  type RoomOptions,
} from "livekit-client";
import { SyncRequestError, type MediaCredentials } from "../sync";
import { useRoomStore } from "../useRoomStore";
import { useMediaConnection } from "./connection";

/** Комната LiveKit без сети: события шлём из теста сами. */
vi.mock("livekit-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("livekit-client")>();
  class FakeRoom {
    static created: FakeRoom[] = [];
    /** Чем ответит connect следующей комнаты; null — пустит. */
    static refuse: Error | null = null;
    readonly handlers = new Map<string, ((...args: unknown[]) => void)[]>();
    readonly refusal = FakeRoom.refuse;
    connect = vi.fn(() =>
      this.refusal ? Promise.reject(this.refusal) : Promise.resolve(),
    );
    disconnect = vi.fn(() => Promise.resolve());
    readonly options: RoomOptions | undefined;
    constructor(options?: RoomOptions) {
      this.options = options;
      FakeRoom.created.push(this);
    }
    on(event: string, handler: (...args: unknown[]) => void) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
      return this;
    }
    emit(event: string, ...args: unknown[]) {
      for (const handler of this.handlers.get(event) ?? []) handler(...args);
    }
  }
  return { ...actual, Room: FakeRoom };
});

/** Пропуск от сервера: что ответить, решает тест. */
const requestMediaToken = vi.hoisted(() =>
  vi.fn<() => Promise<MediaCredentials>>(),
);

/** Стор комнаты без воркера: комнату подставляет тест. */
vi.mock("../useRoomStore", async () => {
  const { defineStore } = await import("pinia");
  const { shallowRef } = await import("vue");
  return {
    useRoomStore: defineStore("room", () => ({
      room: shallowRef<{ roomId: string; you: string } | null>(null),
      requestMediaToken: () => requestMediaToken(),
    })),
  };
});

interface FakeRoom {
  options?: RoomOptions;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  emit(event: string, ...args: unknown[]): void;
}
const FakeRoomClass = Room as unknown as {
  created: FakeRoom[];
  refuse: Error | null;
};
const rooms = () => FakeRoomClass.created;

const credentials: MediaCredentials = {
  serverUrl: "wss://lk.example",
  token: "jwt",
  expiresAt: 60_000,
  roomName: "wt-k7f3q",
  peerId: "peer-petya",
};

let pinia: ReturnType<typeof createPinia>;
let roomStore: { room: { roomId: string; you: string } | null };

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  rooms().length = 0;
  FakeRoomClass.refuse = null;
  roomStore = useRoomStore() as unknown as typeof roomStore;
  requestMediaToken.mockReset();
  requestMediaToken.mockResolvedValue(credentials);
});

afterEach(() => {
  disposePinia(pinia);
});

/** Дать отработать watch, загрузке livekit-client и промисам connect. */
async function settle() {
  await nextTick();
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function enterRoom(you = "peer-petya") {
  roomStore.room = { roomId: "k7f3q", you };
  await settle();
}

describe("useMediaConnection", () => {
  it("вне комнаты ничего не делает", async () => {
    const media = useMediaConnection();
    await settle();
    expect(media.status).toBe("off");
    expect(requestMediaToken).not.toHaveBeenCalled();
  });

  it("вход: берёт пропуск и подключается к LiveKit", async () => {
    const media = useMediaConnection();
    await enterRoom();
    expect(rooms()).toHaveLength(1);
    expect(rooms()[0].connect).toHaveBeenCalledWith("wss://lk.example", "jwt");
    expect(media.status).toBe("ready");
    expect(media.room).toBe(rooms()[0]);
    expect(rooms()[0].options?.publishDefaults?.stopMicTrackOnMute).toBe(true);
  });

  it("выход: отключается и забывает комнату", async () => {
    const media = useMediaConnection();
    await enterRoom();
    roomStore.room = null;
    await settle();
    expect(rooms()[0].disconnect).toHaveBeenCalled();
    expect(media.status).toBe("off");
    expect(media.room).toBeNull();
  });

  it("переподключение LiveKit видно в статусе", async () => {
    const media = useMediaConnection();
    await enterRoom();
    rooms()[0].emit(
      RoomEvent.ConnectionStateChanged,
      ConnectionState.Reconnecting,
    );
    expect(media.status).toBe("reconnecting");
    rooms()[0].emit(
      RoomEvent.ConnectionStateChanged,
      ConnectionState.Connected,
    );
    expect(media.status).toBe("ready");
  });

  it("LiveKit отключил сам — ошибка, «Повторить» подключает заново", async () => {
    const media = useMediaConnection();
    await enterRoom();
    media.preferredMicrophoneId = "headset";
    rooms()[0].emit(RoomEvent.Disconnected, DisconnectReason.SERVER_SHUTDOWN);
    expect(media.status).toBe("failed");
    expect(media.error?.code).toBe("media_unavailable");
    expect(media.room).toBeNull();

    await media.connect();
    await settle();
    expect(rooms()).toHaveLength(2);
    expect(requestMediaToken).toHaveBeenCalledTimes(2);
    expect(media.status).toBe("ready");
    expect(rooms()[1].options?.audioCaptureDefaults?.deviceId).toEqual({
      exact: "headset",
    });
  });

  it("сервер не дал пропуск — ошибка с его кодом, в LiveKit не ходим", async () => {
    requestMediaToken.mockRejectedValueOnce(
      new SyncRequestError("media_unavailable", "LiveKit не настроен"),
    );
    const media = useMediaConnection();
    await enterRoom();
    expect(media.status).toBe("failed");
    expect(media.error).toEqual({
      code: "media_unavailable",
      message: "LiveKit не настроен",
    });
    expect(rooms()).toHaveLength(0);
  });

  it("LiveKit не пустил — ошибка и комната отпущена", async () => {
    FakeRoomClass.refuse = new Error("401");
    const media = useMediaConnection();
    await enterRoom();
    expect(media.status).toBe("failed");
    expect(media.error?.message).toBe("401");
    expect(rooms()[0].disconnect).toHaveBeenCalled();
  });

  it("вышли, пока ждали пропуск, — поздний пропуск не используется", async () => {
    let release!: (value: MediaCredentials) => void;
    requestMediaToken.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    const media = useMediaConnection();
    await enterRoom();
    roomStore.room = null;
    await settle();
    release(credentials);
    await settle();
    expect(rooms()).toHaveLength(0);
    expect(media.status).toBe("off");
  });

  it("вернулись в комнату новым участником — новый пропуск", async () => {
    useMediaConnection();
    await enterRoom("peer-petya");
    await enterRoom("peer-petya-2");
    expect(requestMediaToken).toHaveBeenCalledTimes(2);
    expect(rooms()[0].disconnect).toHaveBeenCalled();
    expect(rooms()).toHaveLength(2);
  });
});
