import { LIMITS } from "@watch-together/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RoomServiceClient,
  ServerError,
  TokenVerifier,
} from "livekit-server-sdk";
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
    expect(claims.roomConfig?.maxParticipants).toBe(LIMITS.maxPeers);
  });

  it("медиакомната живёт минуту без входа и минуту после ухода последнего", async () => {
    const media = new LiveKitMedia(config);
    const { token } = await media.issueToken({
      roomId: "room-1",
      peerId: "peer-1",
      name: "Аня",
    });
    const claims = await new TokenVerifier(
      config.apiKey,
      config.apiSecret,
    ).verify(token);
    // createRoom не вызывается: комнату создаёт первый вход по этим настройкам
    expect(claims.roomConfig).toMatchObject({
      emptyTimeout: 60,
      departureTimeout: 60,
    });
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

describe("LiveKitMedia: удаление участника и комнаты", () => {
  const notFound = () =>
    new ServerError("not_found", "participant not found", 404, "not_found");
  const unavailable = () =>
    new ServerError("unavailable", "try again", 503, "unavailable");

  function create() {
    const onError = vi.fn();
    return { media: new LiveKitMedia(config, undefined, onError), onError };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("«уже нет» считает успехом: без повторов и без записи", async () => {
    const removeParticipant = vi
      .spyOn(RoomServiceClient.prototype, "removeParticipant")
      .mockRejectedValue(notFound());
    // у комнаты — только HTTP 404, без кода Twirp
    const deleteRoom = vi
      .spyOn(RoomServiceClient.prototype, "deleteRoom")
      .mockRejectedValue(new ServerError("http_error", "not found", 404));
    const { media, onError } = create();

    media.removeParticipant("room-1", "peer-1");
    media.closeRoom("room-1");
    await vi.runAllTimersAsync();

    expect(removeParticipant).toHaveBeenCalledTimes(1);
    expect(deleteRoom).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it("после временной ошибки повторяет через 0,5 с и ничего не пишет", async () => {
    const removeParticipant = vi
      .spyOn(RoomServiceClient.prototype, "removeParticipant")
      .mockRejectedValueOnce(unavailable())
      .mockResolvedValueOnce(undefined);
    const { media, onError } = create();

    media.removeParticipant("room-1", "peer-1");
    await vi.advanceTimersByTimeAsync(499);
    expect(removeParticipant).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(removeParticipant).toHaveBeenCalledTimes(2);
    await vi.runAllTimersAsync();

    expect(removeParticipant).toHaveBeenCalledTimes(2);
    expect(removeParticipant).toHaveBeenLastCalledWith("wt-room-1", "peer-1");
    expect(onError).not.toHaveBeenCalled();
  });

  it("сдаётся после трёх повторов через 0,5, 1 и 2 с и пишет ровно одну ошибку", async () => {
    const error = new Error("network down");
    const removeParticipant = vi
      .spyOn(RoomServiceClient.prototype, "removeParticipant")
      .mockRejectedValue(error);
    const { media, onError } = create();

    media.removeParticipant("room-1", "peer-1");
    await vi.advanceTimersByTimeAsync(0);
    expect(removeParticipant).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(removeParticipant).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(removeParticipant).toHaveBeenCalledTimes(3);
    expect(onError).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(removeParticipant).toHaveBeenCalledTimes(4);
    await vi.runAllTimersAsync();

    expect(removeParticipant).toHaveBeenCalledTimes(4);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(error, {
      room: "wt-room-1",
      identity: "peer-1",
    });
  });

  it("неудачное закрытие комнаты пишет комнату без участника", async () => {
    const error = unavailable();
    const deleteRoom = vi
      .spyOn(RoomServiceClient.prototype, "deleteRoom")
      .mockRejectedValue(error);
    const { media, onError } = create();

    media.closeRoom("room-1");
    await vi.runAllTimersAsync();

    expect(deleteRoom).toHaveBeenCalledTimes(4);
    expect(deleteRoom).toHaveBeenCalledWith("wt-room-1");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(error, { room: "wt-room-1" });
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

  it.each(["", "   ", "abc"])(
    "срок пропуска %j — не NaN, а 60 с по умолчанию",
    async (raw) => {
      vi.useFakeTimers();
      vi.setSystemTime(1_000);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const media = mediaFromEnv({
          LIVEKIT_URL: config.url,
          LIVEKIT_API_KEY: config.apiKey,
          LIVEKIT_API_SECRET: config.apiSecret,
          LIVEKIT_TOKEN_TTL_S: raw,
        });
        const { expiresAt } = await media.issueToken({
          roomId: "r",
          peerId: "p",
          name: "Аня",
        });
        expect(expiresAt).toBe(61_000);
        // о мусоре предупреждаем, пустое значение — штатное
        expect(warn).toHaveBeenCalledTimes(raw === "abc" ? 1 : 0);
      } finally {
        warn.mockRestore();
        vi.useRealTimers();
      }
    },
  );
});

it("имя медиакомнаты отличается префиксом", () => {
  expect(mediaRoomName("abc")).toBe("wt-abc");
});
