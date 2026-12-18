import { describe, expect, it } from "vitest";
import { TokenVerifier } from "livekit-server-sdk";
import {
  LiveKitMedia,
  mediaFromEnv,
  MediaUnavailableError,
  mediaRoomName,
  noMedia,
} from "./media.js";

const config = {
  url: "wss://watch-together.livekit.cloud",
  apiKey: "APItest",
  apiSecret: "secret-secret-secret-secret-secret-1234",
  tokenTtlS: 60,
};

describe("LiveKitMedia", () => {
  it("подписывает пропуск только в свою комнату и только на нужные права", async () => {
    const media = new LiveKitMedia(config, () => 1_000);
    const credentials = await media.issueToken({
      roomId: "room-1",
      peerId: "peer-1",
      name: "Аня",
    });

    expect(credentials).toMatchObject({
      serverUrl: config.url,
      roomName: "wt-room-1",
      expiresAt: 61_000,
    });
    const claims = await new TokenVerifier(
      config.apiKey,
      config.apiSecret,
    ).verify(credentials.token);
    expect(claims.sub).toBe("peer-1");
    expect(claims.name).toBe("Аня");
    expect(claims.video).toMatchObject({
      roomJoin: true,
      room: "wt-room-1",
      canPublish: true,
      canPublishSources: ["microphone"],
      canSubscribe: true,
      canPublishData: true,
    });
    // ни администрирования, ни записи, ни создания чужих комнат
    expect(claims.video?.roomAdmin).toBeUndefined();
    expect(claims.video?.roomCreate).toBeUndefined();
    expect(claims.video?.roomRecord).toBeUndefined();
    expect(claims.roomConfig?.maxParticipants).toBe(4);
  });

  it("чужим секретом пропуск не проверяется", async () => {
    const media = new LiveKitMedia(config);
    const { token } = await media.issueToken({
      roomId: "room-1",
      peerId: "peer-1",
      name: "Аня",
    });
    await expect(
      new TokenVerifier(
        config.apiKey,
        "another-secret-another-secret-12",
      ).verify(token),
    ).rejects.toThrow();
  });
});

describe("mediaFromEnv", () => {
  it("без переменных LiveKit возвращает выключенный сервис", async () => {
    const media = mediaFromEnv({ LIVEKIT_URL: config.url });
    expect(media).toBe(noMedia);
    await expect(
      media.issueToken({ roomId: "r", peerId: "p", name: "Аня" }),
    ).rejects.toBeInstanceOf(MediaUnavailableError);
  });

  it("со всеми переменными выдаёт пропуска", () => {
    const media = mediaFromEnv({
      LIVEKIT_URL: config.url,
      LIVEKIT_API_KEY: config.apiKey,
      LIVEKIT_API_SECRET: config.apiSecret,
    });
    expect(media).toBeInstanceOf(LiveKitMedia);
  });

  it("отказывается запускаться с неверным сроком пропуска", () => {
    expect(() =>
      mediaFromEnv({
        LIVEKIT_URL: config.url,
        LIVEKIT_API_KEY: config.apiKey,
        LIVEKIT_API_SECRET: config.apiSecret,
        LIVEKIT_TOKEN_TTL_S: "5",
      }),
    ).toThrow(/LIVEKIT_TOKEN_TTL_S/);
  });
});

it("имя медиакомнаты отличается префиксом", () => {
  expect(mediaRoomName("abc")).toBe("wt-abc");
});
