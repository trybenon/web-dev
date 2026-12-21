import { defineStore } from "pinia";
import { shallowRef, watch } from "vue";
import { useRoomStore } from "../useRoomStore";

/** Локальная громкость собеседников; mute не меняет их микрофоны. */
export const useParticipantVolume = defineStore("participantVolume", () => {
  const roomStore = useRoomStore();
  const volumes = shallowRef<Readonly<Record<string, number>>>({});
  const lastAudible = new Map<string, number>();

  function volumeFor(peerId: string): number {
    return volumes.value[peerId] ?? 100;
  }

  function setVolume(peerId: string, value: number): void {
    const room = roomStore.room;
    if (
      !room ||
      peerId === room.you ||
      !room.peers.some((peer) => peer.peerId === peerId) ||
      !Number.isFinite(value)
    )
      return;
    const volume = Math.round(Math.min(100, Math.max(0, value)));
    if (volume > 0) lastAudible.set(peerId, volume);
    volumes.value = { ...volumes.value, [peerId]: volume };
  }

  function toggleVolume(peerId: string): void {
    setVolume(
      peerId,
      volumeFor(peerId) === 0 ? (lastAudible.get(peerId) ?? 100) : 0,
    );
  }

  watch(
    () => roomStore.room?.roomId,
    () => {
      volumes.value = {};
      lastAudible.clear();
    },
    { flush: "sync" },
  );
  watch(
    () => roomStore.room?.peers,
    (peers) => {
      const ids = new Set(peers?.map((peer) => peer.peerId));
      volumes.value = Object.fromEntries(
        Object.entries(volumes.value).filter(([id]) => ids.has(id)),
      );
      for (const id of lastAudible.keys())
        if (!ids.has(id)) lastAudible.delete(id);
    },
    { flush: "sync" },
  );

  return { volumes, volumeFor, setVolume, toggleVolume };
});
