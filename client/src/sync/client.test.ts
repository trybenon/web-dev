import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serverExamples } from "@watch-together/shared";
import { createSyncClient, playerChannel, type WorkerPort } from "./client";
import { createStubSyncClient } from "./stub";
import type { SyncClient, SyncState } from "./types";
import type { FromWorker, ToWorker } from "./worker-protocol";

let toWorker: ToWorker[];
let fromWorker: (message: FromWorker) => void;
let client: SyncClient;

function fakeWorker(): WorkerPort {
  return {
    post: (message) => toWorker.push(message),
    listen(handler) {
      fromWorker = handler;
    },
  };
}

const roomState: SyncState = {
  connection: "online",
  room: { roomId: "k7f3q", you: "peer-petya", peers: [] },
  playback: serverExamples.playbackState.payload,
  hold: null,
  source: { source: null, checks: [] },
  health: "ok",
};

beforeEach(() => {
  toWorker = [];
  client = createSyncClient({ url: "ws://test/ws", startWorker: fakeWorker });
});

afterEach(() => {
  client.dispose();
  vi.unstubAllGlobals();
});

describe("createSyncClient", () => {
  it("сразу подключается по адресу", () => {
    expect(toWorker).toEqual([{ type: "connect", url: "ws://test/ws" }]);
    expect(client.getState().connection).toBe("connecting");
  });

  it("по умолчанию — /ws на том же хосте, wss для https", () => {
    vi.stubGlobal("location", { protocol: "https:", host: "kromo.online" });
    toWorker = [];
    const other = createSyncClient({ startWorker: fakeWorker });
    expect(toWorker[0]).toEqual({
      type: "connect",
      url: "wss://kromo.online/ws",
    });
    other.dispose();
  });

  it("состояние из воркера — подписчикам и в getState", () => {
    const seen: SyncState[] = [];
    const unsubscribe = client.subscribe((s) => seen.push(s));
    expect(seen).toHaveLength(1); // сразу текущее
    fromWorker({ type: "state", state: roomState });
    expect(client.getState()).toBe(roomState);
    expect(seen[1]).toBe(roomState);
    unsubscribe();
    fromWorker({ type: "state", state: { ...roomState, hold: null } });
    expect(seen).toHaveLength(2);
  });

  it("serverNow — время страницы плюс смещение из воркера", () => {
    fromWorker({ type: "clock", serverOffset: 1_000_000 });
    const before = performance.now();
    const value = client.serverNow();
    expect(value).toBeGreaterThanOrEqual(before + 1_000_000);
    expect(value).toBeLessThanOrEqual(performance.now() + 1_000_000);
  });

  it("на пинг часов отвечает сразу своим временем", () => {
    const before = performance.now();
    fromWorker({ type: "clock:ping", t0: 42 });
    const pong = toWorker.pop();
    expect(pong).toMatchObject({ type: "clock:pong", t0: 42 });
    expect(pong?.type === "clock:pong" && pong.t1).toBeGreaterThanOrEqual(
      before,
    );
  });

  it("команды интерфейса уходят в воркер", () => {
    client.createRoom("Аня");
    client.joinRoom("k7f3q", "Петя");
    client.play();
    client.pause();
    client.seek(5_000);
    client.waitForPeers();
    client.resync();
    client.proposeSource(serverExamples.sourceState.payload.source);
    client.reportSourceMatch(3, false);
    client.leaveRoom();
    expect(toWorker.slice(1)).toEqual([
      { type: "createRoom", name: "Аня" },
      { type: "joinRoom", roomId: "k7f3q", name: "Петя" },
      {
        type: "intent",
        sourceRev: null,
        roomId: undefined,
        intent: { action: "play" },
      },
      {
        type: "intent",
        sourceRev: null,
        roomId: undefined,
        intent: { action: "pause" },
      },
      {
        type: "intent",
        sourceRev: null,
        roomId: undefined,
        intent: { action: "seek", positionMs: 5_000 },
      },
      {
        type: "intent",
        sourceRev: null,
        roomId: undefined,
        intent: { action: "wait" },
      },
      { type: "resync" },
      {
        type: "proposeSource",
        offer: serverExamples.sourceState.payload.source,
      },
      { type: "reportSourceMatch", sourceRev: 3, ok: false },
      { type: "leaveRoom" },
    ]);
  });

  it("ошибки — слушателям onError", () => {
    const errors: string[] = [];
    const off = client.onError((e) => errors.push(e.code));
    fromWorker({
      type: "error",
      error: { code: "room_full", message: "full" },
    });
    off();
    fromWorker({
      type: "error",
      error: { code: "room_not_found", message: "gone" },
    });
    expect(errors).toEqual(["room_full"]);
  });

  it("место в комнате — слушателям onSession, возвращение — с токеном", () => {
    const session = { roomId: "r1", name: "Аня", token: "t1" };
    const seen: unknown[] = [];
    const off = client.onSession((value) => seen.push(value));
    fromWorker({ type: "session", session });
    off();
    fromWorker({ type: "session", session: null });
    expect(seen).toEqual([session]);

    toWorker.length = 0;
    client.joinRoom("r1", "Аня", "t1");
    expect(toWorker).toEqual([
      { type: "joinRoom", roomId: "r1", name: "Аня", sessionToken: "t1" },
    ]);
  });

  it("передаёт комнату и условие первого выбора вместе с результатом сверки", () => {
    fromWorker({ type: "state", state: roomState });
    client.proposeSource(serverExamples.sourceState.payload.source, null);
    client.reportSourceMatch(3, false);
    expect(toWorker.slice(-2)).toEqual([
      {
        type: "proposeSource",
        offer: serverExamples.sourceState.payload.source,
        expectedSourceRev: null,
        roomId: "k7f3q",
      },
      { type: "reportSourceMatch", sourceRev: 3, ok: false, roomId: "k7f3q" },
    ]);
  });

  it("dispose: closed, воркеру — dispose, дальше тишина", () => {
    const seen: SyncState[] = [];
    client.subscribe((s) => seen.push(s));
    client.dispose();
    expect(toWorker[toWorker.length - 1]).toEqual({ type: "dispose" });
    expect(client.getState().connection).toBe("closed");
    expect(seen[seen.length - 1].connection).toBe("closed");
    client.play();
    fromWorker({ type: "state", state: roomState });
    expect(toWorker.some((m) => m.type === "intent")).toBe(false);
    expect(client.getState().connection).toBe("closed");
    client.dispose(); // второй раз ничего не делает
    expect(toWorker.filter((m) => m.type === "dispose")).toHaveLength(1);
  });
});

describe("канал к плееру", () => {
  it("есть только у настоящего клиента", () => {
    const stub = createStubSyncClient();
    expect(playerChannel(client)).toBeDefined();
    expect(playerChannel(stub)).toBeUndefined();
    stub.dispose();
  });

  it("передаёт команды плееру и его отчёты воркеру", () => {
    const channel = playerChannel(client)!;
    const commands: unknown[] = [];
    channel.attach((command) => commands.push(command));
    fromWorker({
      type: "player:command",
      command: { kind: "pause", rev: 1, positionMs: 0 },
    });
    const media = {
      readyState: 4,
      bufferedAheadMs: 1_000,
      playerState: "paused" as const,
      hasSource: true,
      positionMs: 0,
      atMain: 1,
    };
    channel.report(media);
    channel.applied(1);
    channel.reload();
    channel.sample(1_500, 2, true);
    channel.visible();
    channel.detach();
    fromWorker({
      type: "player:command",
      command: { kind: "pause", rev: 2, positionMs: 0 },
    });
    expect(commands).toEqual([{ kind: "pause", rev: 1, positionMs: 0 }]);
    expect(toWorker.slice(1)).toEqual([
      { type: "player:attach" },
      { type: "player:media", media },
      { type: "player:applied", rev: 1 },
      { type: "player:reload" },
      { type: "player:sample", positionMs: 1_500, atMain: 2, frame: true },
      { type: "player:visible" },
      { type: "player:detach" },
    ]);
  });
});
describe("requestMediaToken", () => {
  const credentials = {
    serverUrl: "wss://lk.example",
    token: "jwt",
    expiresAt: 60_000,
    roomName: "wt-k7f3q",
    peerId: "peer-petya",
  };
  const requestIds = () =>
    toWorker.flatMap((m) => (m.type === "mediaToken" ? [m.requestId] : []));

  it("каждый запрос — со своим номером, ответ находит свой запрос", async () => {
    const first = client.requestMediaToken();
    const second = client.requestMediaToken();
    const [a, b] = requestIds();
    expect(a).not.toBe(b);

    fromWorker({
      type: "mediaTokenError",
      requestId: b,
      error: { code: "media_unavailable", message: "off" },
    });
    fromWorker({ type: "mediaToken", requestId: a, credentials });

    await expect(first).resolves.toEqual(credentials);
    await expect(second).rejects.toMatchObject({
      name: "SyncRequestError",
      code: "media_unavailable",
    });
  });

  it("отказ на запрос не попадает в onError", async () => {
    const onError = vi.fn();
    client.onError(onError);
    const request = client.requestMediaToken();
    fromWorker({
      type: "mediaTokenError",
      requestId: requestIds()[0],
      error: { code: "not_joined", message: "?" },
    });
    await expect(request).rejects.toThrow();
    expect(onError).not.toHaveBeenCalled();
  });

  it("без ответа за 10 секунд — media_unavailable", async () => {
    vi.useFakeTimers();
    try {
      const request = client.requestMediaToken();
      vi.advanceTimersByTime(10_000);
      await expect(request).rejects.toMatchObject({
        code: "media_unavailable",
      });
      // поздний ответ уже никому не нужен
      fromWorker({
        type: "mediaToken",
        requestId: requestIds()[0],
        credentials,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("dispose отклоняет ожидающие и новые запросы", async () => {
    const pending = client.requestMediaToken();
    client.dispose();
    await expect(pending).rejects.toMatchObject({ code: "not_joined" });
    await expect(client.requestMediaToken()).rejects.toMatchObject({
      code: "not_joined",
    });
  });

  it("у заглушки LiveKit нет", async () => {
    const stub = createStubSyncClient();
    await expect(stub.requestMediaToken()).rejects.toMatchObject({
      code: "media_unavailable",
    });
    stub.dispose();
  });
});
