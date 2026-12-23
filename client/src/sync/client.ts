/**
 * Настоящий SyncClient: тонкая обёртка на странице над воркером синхронизации.
 *
 * Состояние и ошибки приходят из воркера, команды уходят туда же.
 * Страница отвечает на пинги часов воркера: так воркер знает, насколько
 * его performance.now() расходится с нашим (decisions.md, 3.2).
 */
import {
  SyncRequestError,
  type MediaCredentials,
  type RoomSession,
  type SyncClient,
  type SyncError,
  type SyncState,
} from "./types";
import type {
  FromWorker,
  MediaReport,
  PlayerCommand,
  ToWorker,
} from "./worker-protocol";

/** Связь с воркером: в тестах вместо настоящего подставляется поддельный. */
export interface WorkerPort {
  post(message: ToWorker): void;
  listen(handler: (message: FromWorker) => void): void;
}

export interface SyncClientOptions {
  /** Адрес WebSocket. По умолчанию /ws на том же хосте. */
  url?: string;
  /** Запустить воркер. По умолчанию — sync.worker.ts. */
  startWorker?: () => WorkerPort;
}

/** Канал между клиентом и мостом к плееру: в публичный SyncClient не входит. */
export interface PlayerChannel {
  attach(onCommand: (command: PlayerCommand) => void): void;
  detach(): void;
  report(media: MediaReport): void;
  applied(rev: number): void;
  reload(): void;
  setEnabled(enabled: boolean): void;
  sample(positionMs: number, atMain: number, frame: boolean): void;
  visible(): void;
}

const channels = new WeakMap<SyncClient, PlayerChannel>();
/**
 * Столько, мс, ждём пропуск. Ответ может не прийти вовсе: связь оборвалась
 * или сервер выбросил запрос за превышение частоты.
 */
const MEDIA_TOKEN_TIMEOUT_MS = 10_000;

interface PendingMedia {
  resolve(credentials: MediaCredentials): void;
  reject(error: SyncRequestError): void;
  timer: ReturnType<typeof setTimeout>;
}

/** Канал к плееру для клиента из createSyncClient; у заглушки его нет. */
export function playerChannel(client: SyncClient): PlayerChannel | undefined {
  return channels.get(client);
}

function startWorker(): WorkerPort {
  const worker = new Worker(new URL("./sync.worker.ts", import.meta.url), {
    type: "module",
  });
  return {
    post: (message) => worker.postMessage(message),
    listen(handler) {
      worker.onmessage = (event: MessageEvent<FromWorker>) =>
        handler(event.data);
    },
  };
}

function defaultUrl(): string {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}/ws`;
}

export function createSyncClient(options: SyncClientOptions = {}): SyncClient {
  const port = (options.startWorker ?? startWorker)();
  let state: SyncState = {
    connection: "connecting",
    room: null,
    playback: null,
    hold: null,
    source: { source: null, checks: [] },
    health: "ok",
  };
  /** Время сервера минус время страницы, мс; 0 — пока не откалибровано. */
  let serverOffset = 0;
  let disposed = false;
  const listeners = new Set<(state: SyncState) => void>();
  const errorListeners = new Set<(error: SyncError) => void>();
  const sessionListeners = new Set<(session: RoomSession | null) => void>();
  let onCommand: ((command: PlayerCommand) => void) | null = null;

  /** Запросы пропуска, которые ждут ответа, по requestId. */
  const pendingMedia = new Map<string, PendingMedia>();
  let lastRequestId = 0;

  /** Снять запрос с ожидания. Ответ на неизвестный запрос — undefined. */
  function takeMedia(requestId: string): PendingMedia | undefined {
    const pending = pendingMedia.get(requestId);
    if (!pending) return undefined;
    clearTimeout(pending.timer);
    pendingMedia.delete(requestId);
    return pending;
  }

  function send(message: ToWorker): void {
    if (!disposed) port.post(message);
  }

  port.listen((message) => {
    if (disposed) return;
    switch (message.type) {
      case "state":
        state = message.state;
        for (const listener of listeners) listener(state);
        return;
      case "clock":
        serverOffset = message.serverOffset;
        return;
      case "error":
        for (const listener of errorListeners) listener(message.error);
        return;
      case "session":
        for (const listener of sessionListeners) listener(message.session);
        return;
      case "clock:ping":
        // отвечаем сразу: в t1 — наше время приёма
        port.post({
          type: "clock:pong",
          t0: message.t0,
          t1: performance.now(),
        });
        return;
      case "player:command":
        onCommand?.(message.command);
        return;
      case "mediaToken":
        takeMedia(message.requestId)?.resolve(message.credentials);
        return;
      case "mediaTokenError": {
        const { code, message: text } = message.error;
        takeMedia(message.requestId)?.reject(new SyncRequestError(code, text));
        return;
      }
    }
  });
  port.post({ type: "connect", url: options.url ?? defaultUrl() });

  const client: SyncClient = {
    getState: () => state,
    serverNow: () => performance.now() + serverOffset,
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => {
        listeners.delete(listener);
      };
    },
    onError(listener) {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
    createRoom: (name) => send({ type: "createRoom", name }),
    joinRoom: (roomId, name, sessionToken) =>
      send({
        type: "joinRoom",
        roomId,
        name,
        ...(sessionToken ? { sessionToken } : {}),
      }),
    onSession(listener) {
      sessionListeners.add(listener);
      return () => {
        sessionListeners.delete(listener);
      };
    },
    leaveRoom: () => send({ type: "leaveRoom" }),
    play: () =>
      send({
        type: "intent",
        roomId: state.room?.roomId,
        sourceRev: state.source.source?.rev ?? null,
        intent: { action: "play" },
      }),
    pause: () =>
      send({
        type: "intent",
        roomId: state.room?.roomId,
        sourceRev: state.source.source?.rev ?? null,
        intent: { action: "pause" },
      }),
    seek: (positionMs) =>
      send({
        type: "intent",
        roomId: state.room?.roomId,
        sourceRev: state.source.source?.rev ?? null,
        intent: { action: "seek", positionMs },
      }),
    proposeSource: (offer, expectedSourceRev) =>
      send({
        type: "proposeSource",
        offer,
        ...(expectedSourceRev !== undefined ? { expectedSourceRev } : {}),
        ...(state.room ? { roomId: state.room.roomId } : {}),
      }),
    waitForPeers: () =>
      send({
        type: "intent",
        roomId: state.room?.roomId,
        sourceRev: state.source.source?.rev ?? null,
        intent: { action: "wait" },
      }),
    resync: () => send({ type: "resync" }),
    reportSourceMatch: (sourceRev, ok) =>
      send({
        type: "reportSourceMatch",
        sourceRev,
        ok,
        ...(state.room ? { roomId: state.room.roomId } : {}),
      }),

    requestMediaToken() {
      if (disposed) {
        return Promise.reject(
          new SyncRequestError("not_joined", "Клиент закрыт"),
        );
      }
      // номер нужен только чтобы узнать свой ответ: хватает счётчика
      const requestId = `m-${++lastRequestId}`;
      return new Promise<MediaCredentials>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingMedia.delete(requestId);
          reject(
            new SyncRequestError("media_unavailable", "Сервер не ответил"),
          );
        }, MEDIA_TOKEN_TIMEOUT_MS);
        pendingMedia.set(requestId, { resolve, reject, timer });
        send({ type: "mediaToken", requestId });
      });
    },

    dispose() {
      if (disposed) return;
      // воркер сам выйдет из комнаты, закроет сокет и завершится
      send({ type: "dispose" });
      disposed = true;
      for (const requestId of [...pendingMedia.keys()]) {
        takeMedia(requestId)?.reject(
          new SyncRequestError("not_joined", "Клиент закрыт"),
        );
      }
      onCommand = null;
      state = { ...state, connection: "closed" };
      for (const listener of listeners) listener(state);
      listeners.clear();
      errorListeners.clear();
    },
  };

  channels.set(client, {
    attach(handler) {
      onCommand = handler;
      send({ type: "player:attach" });
    },
    detach() {
      onCommand = null;
      send({ type: "player:detach" });
    },
    report: (media) => send({ type: "player:media", media }),
    applied: (rev) => send({ type: "player:applied", rev }),
    reload: () => send({ type: "player:reload" }),
    setEnabled: (enabled) => send({ type: "player:enabled", enabled }),
    sample: (positionMs, atMain, frame) =>
      send({ type: "player:sample", positionMs, atMain, frame }),
    visible: () => send({ type: "player:visible" }),
  });
  return client;
}
