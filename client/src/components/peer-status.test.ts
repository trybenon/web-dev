import { describe, expect, it } from "vitest";
import { serverExamples, type Presence } from "@watch-together/shared";
import type { PeerView, RoomView } from "../sync";
import { laggingPeers, peerStatus } from "./peer-status";

/** Участник с файлом, готовый и синхронный; changes — что испортить. */
function peer(
  peerId: string,
  changes: Partial<Presence> = {},
  connection: PeerView["connection"] = "online",
): PeerView {
  return {
    peerId,
    name: peerId.toUpperCase(),
    connection,
    presence: {
      readyState: 4,
      bufferedAheadMs: 5_000,
      playerState: "playing",
      hasSource: true,
      deviationMs: 0,
      deviationAt: 0,
      appliedRev: 1,
      rttMs: 20,
      health: "ok",
      ...changes,
    },
  };
}

describe("peerStatus", () => {
  it.each([
    [peer("a"), "Готов"],
    [peer("a", { health: "catching_up" }), "Догоняет"],
    [peer("a", { health: "failed" }), "Не удалось синхронизироваться"],
    [peer("a", { playerState: "seeking" }), "Синхронизация"],
    [peer("a", { playerState: "buffering" }), "Загружается"],
    [peer("a", { readyState: 2 }), "Загружается"],
    [peer("a", { deviationMs: 2_400 }), "Отстаёт на 2 с"],
    [peer("a", {}, "reconnecting"), "Переподключается"],
  ])("%#: %o → %s", (p, label) => {
    expect(peerStatus(p)?.label).toBe(label);
  });

  it("без отчёта и без файла подписывать нечего", () => {
    expect(peerStatus({ ...peer("a"), presence: null })).toBeNull();
    expect(peerStatus(peer("a", { hasSource: false }))).toBeNull();
  });

  it("важное — первым: отказ важнее загрузки, отставание важнее «догоняет»", () => {
    expect(peerStatus(peer("a", { health: "failed", readyState: 1 }))).toEqual({
      kind: "failed",
      label: "Не удалось синхронизироваться",
    });
    expect(
      peerStatus(peer("a", { health: "catching_up", deviationMs: 3_000 }))
        ?.kind,
    ).toBe("behind");
  });

  it("опережение — не отставание", () => {
    expect(peerStatus(peer("a", { deviationMs: -2_000 }))?.kind).toBe("ready");
  });
});

describe("laggingPeers", () => {
  it("ждать стоит тех, кто грузится, отстал или сдался — кроме меня", () => {
    const room: RoomView = {
      roomId: "r",
      you: "me",
      peers: [
        peer("me", { readyState: 1 }),
        peer("ready"),
        peer("catching", { health: "catching_up" }),
        peer("loading", { readyState: 1 }),
        peer("behind", { deviationMs: 1_500 }),
        peer("failed", { health: "failed" }),
        peer("seeking", { playerState: "seeking" }),
        peer("stuck", { playerState: "seeking", deviationMs: 1_500 }),
        peer("gone", { readyState: 1 }, "reconnecting"),
        peer("watcher", { hasSource: false }),
      ],
    };
    expect(laggingPeers(room).map((p) => p.peerId)).toEqual([
      "loading",
      "behind",
      "failed",
      "stuck",
    ]);
  });

  it("с общим файлом не ждём только тех, чей файл точно другой", () => {
    const room: RoomView = {
      roomId: "r",
      you: "me",
      peers: [
        peer("matched", { readyState: 1 }),
        peer("other", { readyState: 1 }),
        // видео уже грузится, но метаданных нет — сверки тоже ещё нет
        peer("unchecked", { readyState: 0 }),
      ],
    };
    const { source } = serverExamples.sourceState.payload;
    const checks = [
      { peerId: "matched", ok: true },
      { peerId: "other", ok: false },
    ];

    expect(laggingPeers(room, { source, checks }).map((p) => p.peerId)).toEqual(
      ["matched", "unchecked"],
    );
    // общего файла ещё нет — барьер ждёт всех, сверка ни при чём
    expect(laggingPeers(room, { source: null, checks: [] })).toHaveLength(3);
  });
});
