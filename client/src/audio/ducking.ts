import { defineStore } from "pinia";
import { computed, ref, watch, type Ref } from "vue";
import { useRoomStore } from "../useRoomStore";
import { useVoiceStore } from "../livekit/voice";
import { useParticipantAudio } from "../livekit/participant-audio";
import { useParticipantVolume } from "../livekit/participant-volume";

const SPEECH_FACTOR = 0.3;
const SILENCE_HOLD_MS = 500;

export const useMovieDucking = defineStore("movieDucking", () => {
  const roomStore = useRoomStore();
  const voice = useVoiceStore();
  const audio = useParticipantAudio();
  const levels = useParticipantVolume();
  const enabled = ref(false);
  const factor = ref(1);

  const speech = computed(() => {
    const room = roomStore.room;
    if (!room) return false;
    return room.peers.some((peer) => {
      if (audio.statusFor(peer.peerId) !== "speaking") return false;
      if (peer.peerId === room.you) return voice.microphoneEnabled;
      return (
        voice.soundEnabled &&
        voice.voicesVolume > 0 &&
        levels.volumeFor(peer.peerId) > 0
      );
    });
  });

  watch(
    [enabled, speech, () => roomStore.room?.roomId],
    ([on, speaking, roomId], previous, onCleanup) => {
      if (roomId !== previous?.[2]) factor.value = 1;
      if (!on || !roomId) {
        factor.value = 1;
      } else if (speaking) {
        factor.value = SPEECH_FACTOR;
      } else if (factor.value !== 1) {
        const timer = setTimeout(() => {
          factor.value = 1;
        }, SILENCE_HOLD_MS);
        onCleanup(() => clearTimeout(timer));
      }
    },
    { immediate: true, flush: "sync" },
  );

  return { enabled, factor };
});

/** Меняет только реальную громкость плеера, сохраняя значение ползунка. */
export function useDuckedMovieVolume(
  video: Readonly<Ref<HTMLVideoElement | null>>,
  baseVolume: () => number,
): void {
  const ducking = useMovieDucking();
  watch(
    [video, baseVolume, () => ducking.factor],
    ([element, base, factor], _, onCleanup) => {
      if (!element) return;
      const target = Math.min(1, Math.max(0, base / 100)) * factor;
      if (target === 0 || target === element.volume || document.hidden) {
        element.volume = target;
        return;
      }
      const from = element.volume;
      const started = performance.now();
      const duration = target < from ? 150 : 250;
      let frame = 0;
      function step(now: number): void {
        if (!element) return;
        const progress = Math.min(1, Math.max(0, (now - started) / duration));
        const eased = progress * (2 - progress);
        element.volume = from + (target - from) * eased;
        if (progress < 1) frame = requestAnimationFrame(step);
      }
      frame = requestAnimationFrame(step);
      function finishInBackground(): void {
        if (document.hidden && element) {
          cancelAnimationFrame(frame);
          element.volume = target;
        }
      }
      // rAF в скрытой вкладке останавливается; громкость должна обновляться.
      document.addEventListener("visibilitychange", finishInBackground);
      onCleanup(() => {
        cancelAnimationFrame(frame);
        document.removeEventListener("visibilitychange", finishInBackground);
      });
    },
    { immediate: true, flush: "sync" },
  );
}
