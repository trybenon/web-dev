import { defineStore } from "pinia";
import { shallowRef, watch } from "vue";
import { useMediaConnection } from "./connection";

export type ParticipantAudioStatus =
  "unavailable" | "muted" | "idle" | "speaking";

/** Снимки SDK: список людей по-прежнему задаёт комната приложения. */
export const useParticipantAudio = defineStore("participantAudio", () => {
  const media = useMediaConnection();
  const states = shallowRef<ReadonlyMap<string, ParticipantAudioStatus>>(
    new Map(),
  );

  function refresh(): void {
    const room = media.room;
    const next = new Map<string, ParticipantAudioStatus>();
    if (room && media.status === "ready") {
      for (const participant of [
        room.localParticipant,
        ...room.remoteParticipants.values(),
      ]) {
        const status =
          participant.connectionQuality === "lost"
            ? "unavailable"
            : !participant.isMicrophoneEnabled
              ? "muted"
              : participant.isSpeaking
                ? "speaking"
                : "idle";
        next.set(participant.identity, status);
      }
    }
    states.value = next;
  }

  function statusFor(peerId: string): ParticipantAudioStatus {
    return states.value.get(peerId) ?? "unavailable";
  }

  watch(
    () => media.room,
    (room, _, onCleanup) => {
      refresh();
      if (!room) return;
      const events = [
        "participantConnected",
        "participantDisconnected",
        "trackPublished",
        "trackUnpublished",
        "trackMuted",
        "trackUnmuted",
        "localTrackPublished",
        "localTrackUnpublished",
        "activeSpeakersChanged",
        "connectionQualityChanged",
      ] as const;
      for (const event of events) room.on(event, refresh);
      onCleanup(() => {
        for (const event of events) room.off(event, refresh);
      });
    },
    { immediate: true, flush: "sync" },
  );
  watch(() => media.status, refresh, { flush: "sync" });

  return { states, statusFor };
});
