import { LIMITS, type PeerId, type RoomId } from "@watch-together/shared";
import {
  AccessToken,
  RoomConfiguration,
  RoomServiceClient,
  ServerError,
  TrackSource,
} from "livekit-server-sdk";

const DEFAULT_TOKEN_TTL_S = 60; // по истечении подключение не рвётся
/** Сколько LiveKit держит комнату, в которую никто не вошёл. */
const EMPTY_ROOM_TIMEOUT_S = 60;
/** Сколько LiveKit держит комнату после ухода последнего участника. */
const DEPARTURE_TIMEOUT_S = 60;
/** Паузы перед повторами удаления: первая попытка и до трёх повторов. */
const CLEANUP_RETRY_DELAYS_MS = [500, 1_000, 2_000];

export interface MediaGrant {
  roomId: RoomId;
  peerId: PeerId;
  name: string;
}
export interface MediaCredentials {
  serverUrl: string;
  token: string;
  expiresAt: number; // мс Unix epoch
  roomName: string;
}

export interface MediaService {
  issueToken(grant: MediaGrant): Promise<MediaCredentials>;
  removeParticipant(roomId: RoomId, peerId: PeerId): void;
  closeRoom(roomId: RoomId): void;
}
export class MediaUnavailableError extends Error {}

export function mediaRoomName(roomId: RoomId): string {
  return `wt-${roomId}`;
}

export interface LiveKitConfig {
  url: string;
  apiKey: string;
  apiSecret: string;
  tokenTtlS: number;
}

/** Что не удалось убрать из LiveKit. */
export interface MediaCleanupContext {
  room: string;
  identity?: string;
}
export type MediaErrorReporter = (
  error: unknown,
  context: MediaCleanupContext,
) => void;

/** В журнал сервера — вместе с комнатой и участником. */
export const logMediaError: MediaErrorReporter = (error, context) => {
  console.error("LiveKit: не удалось убрать после повторов", context, error);
};

/** Участника или комнаты в LiveKit уже нет — убирать нечего. */
function isGone(error: unknown): boolean {
  // TwirpError из SDK — устаревшее имя этого же класса
  return (
    error instanceof ServerError &&
    (error.code === "not_found" || error.status === 404)
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class LiveKitMedia implements MediaService {
  private readonly admin: RoomServiceClient;

  constructor(
    private readonly config: LiveKitConfig,
    private readonly now: () => number = Date.now,
    private readonly onError: MediaErrorReporter = logMediaError,
  ) {
    // серверный API ходит по https, клиенты — по wss
    this.admin = new RoomServiceClient(
      config.url.replace(/^ws/, "http"),
      config.apiKey,
      config.apiSecret,
    );
  }
  async issueToken({
    roomId,
    peerId,
    name,
  }: MediaGrant): Promise<MediaCredentials> {
    const roomName = mediaRoomName(roomId);
    const token = new AccessToken(this.config.apiKey, this.config.apiSecret, {
      identity: peerId,
      name,
      ttl: this.config.tokenTtlS,
    });
    token.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canPublishSources: [TrackSource.MICROPHONE],
      canSubscribe: true,
      canPublishData: true,
    });
    // createRoom не вызываем: LiveKit создаёт комнату при первом входе
    // по настройкам из пропуска, поэтому они едут в каждом
    token.roomConfig = new RoomConfiguration({
      maxParticipants: LIMITS.maxPeers,
      emptyTimeout: EMPTY_ROOM_TIMEOUT_S,
      departureTimeout: DEPARTURE_TIMEOUT_S,
    });
    const issuedAt = this.now();
    return {
      serverUrl: this.config.url,
      token: await token.toJwt(),
      expiresAt: issuedAt + this.config.tokenTtlS * 1000,
      roomName,
    };
  }
  removeParticipant(roomId: RoomId, peerId: PeerId): void {
    // участник мог и не подключаться к LiveKit — тогда его там просто нет
    const room = mediaRoomName(roomId);
    this.cleanup({ room, identity: peerId }, () =>
      this.admin.removeParticipant(room, peerId),
    );
  }

  closeRoom(roomId: RoomId): void {
    const room = mediaRoomName(roomId);
    this.cleanup({ room }, () => this.admin.deleteRoom(room));
  }

  /** Повторы идут в фоне: ответ на выход их не ждёт. */
  private cleanup(
    context: MediaCleanupContext,
    operation: () => Promise<unknown>,
  ): void {
    void this.retry(context, operation);
  }

  private async retry(
    context: MediaCleanupContext,
    operation: () => Promise<unknown>,
  ): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await operation();
        return;
      } catch (error) {
        if (isGone(error)) return;
        const delay = CLEANUP_RETRY_DELAYS_MS[attempt];
        if (delay === undefined) {
          this.onError(error, context);
          return;
        }
        await sleep(delay);
      }
    }
  }
}
export const noMedia: MediaService = {
  issueToken: () =>
    Promise.reject(new MediaUnavailableError("LiveKit не настроен")),
  removeParticipant: () => undefined,
  closeRoom: () => undefined,
};

/** Пусто или не число — срок по умолчанию; число вне 10–3600 — ошибка запуска. */
function parseTokenTtl(raw: string | undefined): number {
  if (!raw?.trim()) return DEFAULT_TOKEN_TTL_S;
  const ttl = Number(raw);
  if (Number.isNaN(ttl)) {
    console.warn(
      `LIVEKIT_TOKEN_TTL_S="${raw}" — не число, берём ${DEFAULT_TOKEN_TTL_S} с`,
    );
    return DEFAULT_TOKEN_TTL_S;
  }
  if (!Number.isInteger(ttl) || ttl < 10 || ttl > 3600) {
    throw new Error(
      "LIVEKIT_TOKEN_TTL_S должен быть целым числом от 10 до 3600",
    );
  }
  return ttl;
}

export function mediaFromEnv(
  env: NodeJS.ProcessEnv,
  onError?: MediaErrorReporter,
): MediaService {
  const url = env.LIVEKIT_URL;
  const apiKey = env.LIVEKIT_API_KEY;
  const apiSecret = env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) return noMedia;
  const ttl = parseTokenTtl(env.LIVEKIT_TOKEN_TTL_S);
  return new LiveKitMedia(
    { url, apiKey, apiSecret, tokenTtlS: ttl },
    undefined,
    onError,
  );
}
