import { createPinia, disposePinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useParticipantVolume } from "./participant-volume";
import { useRoomStore } from "../useRoomStore";

vi.mock("../useRoomStore", async () => {
  const { defineStore } = await import("pinia");
  const { shallowRef } = await import("vue");
  return {
    useRoomStore: defineStore("room", () => ({
      room: shallowRef<unknown>(null),
    })),
  };
});

let pinia: ReturnType<typeof createPinia>;
let roomStore: {
  room: { roomId: string; you: string; peers: { peerId: string }[] } | null;
};
beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  roomStore = useRoomStore() as unknown as typeof roomStore;
  roomStore.room = {
    roomId: "room",
    you: "you",
    peers: ["you", "anna", "boris"].map((peerId) => ({ peerId })),
  };
});
afterEach(() => disposePinia(pinia));

describe("персональная громкость", () => {
  it("изменяет только выбранного собеседника и восстанавливает уровень после mute", () => {
    const volume = useParticipantVolume();
    volume.setVolume("anna", 42);
    volume.toggleVolume("anna");
    expect(volume.volumeFor("anna")).toBe(0);
    expect(volume.volumeFor("boris")).toBe(100);
    volume.toggleVolume("anna");
    expect(volume.volumeFor("anna")).toBe(42);
    volume.setVolume("anna", 25);
    volume.setVolume("anna", 0);
    volume.toggleVolume("anna");
    expect(volume.volumeFor("anna")).toBe(25);
  });

  it("ограничивает диапазон и игнорирует свой микрофон, неизвестного участника и NaN", () => {
    const volume = useParticipantVolume();
    volume.setVolume("anna", 200);
    expect(volume.volumeFor("anna")).toBe(100);
    volume.setVolume("anna", -10);
    expect(volume.volumeFor("anna")).toBe(0);
    volume.setVolume("anna", NaN);
    volume.setVolume("you", 0);
    volume.setVolume("unknown", 0);
    expect(volume.volumeFor("anna")).toBe(0);
    expect(volume.volumeFor("you")).toBe(100);
    expect(volume.volumeFor("unknown")).toBe(100);
  });

  it("сохраняет уровень при обновлении комнаты и очищает ушедших и прошлую комнату", () => {
    const volume = useParticipantVolume();
    volume.setVolume("anna", 40);
    volume.setVolume("boris", 60);
    roomStore.room = { ...roomStore.room!, peers: [...roomStore.room!.peers] };
    expect(volume.volumeFor("anna")).toBe(40);
    roomStore.room = {
      ...roomStore.room!,
      peers: [{ peerId: "you" }, { peerId: "anna" }],
    };
    expect(volume.volumeFor("boris")).toBe(100);
    roomStore.room = { ...roomStore.room!, roomId: "other" };
    expect(volume.volumeFor("anna")).toBe(100);
    roomStore.room = null;
    expect(volume.volumes).toEqual({});
  });
});
