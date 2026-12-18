import { LIMITS, type PeerId, type RoomId } from "@watch-together/shared";
import {
  AccessToken,
  RoomConfiguration,
  RoomServiceClient,
  TrackSource,
} from "livekit-server-sdk";

const DEFAULT_TOKEN_TTL_S = 60; // по истечении подключение не рвётся
const EMPTY_ROOM_TIMEOUT_S = 60;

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
export class LiveKitMedia implements MediaService {
  private readonly admin: RoomServiceClient;

  constructor(
    private readonly config: LiveKitConfig,
    private readonly now: () => number = Date.now,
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
    // LiveKit создаёт комнату при первом входе: настройки едут в каждом пропуске
    token.roomConfig = new RoomConfiguration({
      maxParticipants: LIMITS.maxPeers,
      emptyTimeout: EMPTY_ROOM_TIMEOUT_S,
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
    // как получится: участник мог и не подключаться к LiveKit
    this.admin
      .removeParticipant(mediaRoomName(roomId), peerId)
      .catch(() => undefined);
  }

  closeRoom(roomId: RoomId): void {
    this.admin.deleteRoom(mediaRoomName(roomId)).catch(() => undefined);
  }
}
export const noMedia: MediaService = {
  issueToken: () =>
    Promise.reject(new MediaUnavailableError("LiveKit не настроен")),
  removeParticipant: () => undefined,
  closeRoom: () => undefined,
};

export function mediaFromEnv(env: NodeJS.ProcessEnv): MediaService {
  const url = env.LIVEKIT_URL;
  const apiKey = env.LIVEKIT_API_KEY;
  const apiSecret = env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) return noMedia;
  const rawTtl = env.LIVEKIT_TOKEN_TTL_S;
  const ttl = rawTtl ? Number(rawTtl) : DEFAULT_TOKEN_TTL_S;
  if (!Number.isInteger(ttl) || ttl < 10 || ttl > 3600) {
    throw new Error(
      "LIVEKIT_TOKEN_TTL_S должен быть целым числом от 10 до 3600",
    );
  }
  return new LiveKitMedia({ url, apiKey, apiSecret, tokenTtlS: ttl });
}
