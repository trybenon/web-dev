import { defineStore } from "pinia";
import { ref, watch } from "vue";
import { useMediaConnection } from "./connection";
import type {
  RemoteTrack,
  RemoteTrackPublication,
  RemoteParticipant,
} from "livekit-client";
import { createVoiceMixer } from "../audio/mixer";
import { useAudioOutput } from "../audio/output";
import { useParticipantVolume } from "./participant-volume";

export const useVoiceStore = defineStore("voice", () => {
  const media = useMediaConnection();
  const output = useAudioOutput();
  const participantVolume = useParticipantVolume();

  const microphoneEnabled = ref(false);
  const microphonePending = ref(false);
  const microphoneError = ref<string | null>(null);
  const soundEnabled = ref(false);
  const soundPending = ref(false);
  const soundError = ref<string | null>(null);
  const voicesVolume = ref(100);

  let lastAudibleVoicesVolume = 100;

  watch(
    voicesVolume,
    (value) => {
      if (value > 0) lastAudibleVoicesVolume = value;
    },
    { flush: "sync" },
  );

  function toggleVoicesVolume(): void {
    voicesVolume.value = voicesVolume.value === 0 ? lastAudibleVoicesVolume : 0;
  }

  let audioContext: AudioContext | null = null;

  watch(
    () => media.room,
    (room, _, onCleanup) => {
      microphoneEnabled.value = false;
      microphonePending.value = false;
      microphoneError.value = null;

      if (!room) return;

      const participant = room.localParticipant;

      function syncMicrophoneState() {
        microphoneEnabled.value = participant.isMicrophoneEnabled;
      }

      const events = [
        "localTrackPublished",
        "localTrackUnpublished",
        "trackMuted",
        "trackUnmuted",
      ] as const;

      for (const event of events) {
        participant.on(event, syncMicrophoneState);
      }

      syncMicrophoneState();

      onCleanup(() => {
        for (const event of events) {
          participant.off(event, syncMicrophoneState);
        }
      });
    },
    { immediate: true, flush: "sync" },
  );

  watch(
    () => media.room,
    (room, _, onCleanup) => {
      soundEnabled.value = false;
      soundPending.value = false;
      soundError.value = null;

      if (!room) return;

      let context: AudioContext;

      try {
        context = new AudioContext();
      } catch {
        soundError.value = "Не удалось создать аудиовыход.";
        return;
      }

      audioContext = context;
      const detachOutput = output.attach(context);
      const mixer = createVoiceMixer(
        context,
        output.destination ?? context.destination,
      );

      const stopVolumeWatch = watch(
        voicesVolume,
        (value) => mixer.setVolume(value / 100),
        { immediate: true, flush: "sync" },
      );
      const stopParticipantVolumeWatch = watch(
        () => participantVolume.volumes,
        (volumes) => {
          for (const [peerId, volume] of Object.entries(volumes))
            mixer.setParticipantVolume(peerId, volume / 100);
        },
        { immediate: true, flush: "sync" },
      );

      function syncSoundState() {
        soundEnabled.value =
          context.state === "running" && output.playbackReady.value;
      }
      const stopPlaybackWatch = watch(output.playbackReady, syncSoundState);

      function attachTrack(track: RemoteTrack, peerId: string) {
        mixer.setParticipantVolume(
          peerId,
          participantVolume.volumeFor(peerId) / 100,
        );
        mixer.addTrack(track.mediaStreamTrack, peerId);
      }

      function addTrack(
        track: RemoteTrack,
        _publication: RemoteTrackPublication,
        participant: RemoteParticipant,
      ) {
        attachTrack(track, participant.identity);
      }

      function removeTrack(track: RemoteTrack) {
        mixer.removeTrack(track.mediaStreamTrack);
      }

      context.addEventListener("statechange", syncSoundState);

      room.on("trackSubscribed", addTrack);
      room.on("trackUnsubscribed", removeTrack);
      const refreshOutputDevices = () => void output.refresh();
      room.on("localTrackPublished", refreshOutputDevices);

      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.audioTrackPublications.values()) {
          if (publication.track) {
            attachTrack(publication.track, participant.identity);
          }
        }
      }

      syncSoundState();

      onCleanup(() => {
        room.off("trackSubscribed", addTrack);
        room.off("trackUnsubscribed", removeTrack);
        room.off("localTrackPublished", refreshOutputDevices);

        context.removeEventListener("statechange", syncSoundState);
        stopPlaybackWatch();
        detachOutput();
        stopVolumeWatch();
        stopParticipantVolumeWatch();
        mixer.dispose();
        audioContext = null;

        void context.close().catch(() => {});
      });
    },
    { immediate: true, flush: "sync" },
  );

  async function enableSound(): Promise<void> {
    const context = audioContext;

    if (!context || media.status !== "ready" || soundPending.value) {
      return;
    }

    soundPending.value = true;
    soundError.value = null;

    try {
      await Promise.all([context.resume(), output.resume()]);

      if (audioContext !== context) return;

      soundEnabled.value =
        context.state === "running" && output.playbackReady.value;

      if (!soundEnabled.value) {
        soundError.value = "Браузер пока не разрешил воспроизведение.";
      }
    } catch {
      if (audioContext === context) {
        soundError.value = "Не удалось включить звук. Попробуйте ещё раз.";
      }
    } finally {
      if (audioContext === context) {
        soundPending.value = false;
      }
    }
  }

  async function setMicrophoneEnabled(enabled: boolean): Promise<void> {
    if (microphonePending.value) return;

    const room = media.room;

    if (!room || media.status !== "ready") {
      microphoneError.value = "Сначала подключитесь к голосовой связи.";
      return;
    }

    microphonePending.value = true;
    microphoneError.value = null;

    try {
      const publication = await room.localParticipant.setMicrophoneEnabled(
        enabled,
        {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      );

      if (media.room !== room) {
        if (publication?.track) {
          await room.localParticipant.unpublishTrack(publication.track);
        }
        return;
      }

      microphoneEnabled.value = room.localParticipant.isMicrophoneEnabled;
    } catch (error) {
      if (media.room !== room) return;

      const name =
        error instanceof Error || error instanceof DOMException
          ? error.name
          : "";

      if (name === "NotAllowedError") {
        microphoneError.value = "Разрешите доступ к микрофону в браузере.";
      } else if (name === "NotFoundError") {
        microphoneError.value = "Микрофон не найден.";
      } else if (name === "NotReadableError") {
        microphoneError.value =
          "Не удалось получить доступ к микрофону. Возможно, он занят.";
      } else {
        microphoneError.value =
          "Не удалось изменить состояние микрофона. Попробуйте ещё раз.";
      }
    } finally {
      if (media.room === room) {
        microphonePending.value = false;
      }
    }
  }

  return {
    microphoneEnabled,
    microphonePending,
    microphoneError,
    setMicrophoneEnabled,
    soundEnabled,
    soundPending,
    soundError,
    enableSound,
    voicesVolume,
    toggleVoicesVolume,
    audioOutputDevices: output.devices,
    selectedAudioOutput: output.selectedId,
    audioOutputSupported: output.supported,
    audioOutputPending: output.pending,
    audioOutputError: output.error,
    selectAudioOutput: output.selectDevice,
    attachMovieOutput: output.attachMediaElement,
  };
});
if (import.meta.hot) {
  // Setup этого стора владеет AudioContext и подписками SDK. Обычный Pinia HMR
  // запускает setup повторно, оставляя прежний звуковой путь живым.
  import.meta.hot.accept(() => window.location.reload());
}
