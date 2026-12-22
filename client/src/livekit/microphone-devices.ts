import { defineStore } from "pinia";
import { ref, watch } from "vue";
import { useMediaConnection } from "./connection";
import { useVoiceStore } from "./voice";

export const useMicrophoneDevices = defineStore("microphoneDevices", () => {
  const media = useMediaConnection();
  const voice = useVoiceStore();

  const microphones = ref<MediaDeviceInfo[]>([]);
  const selectedId = ref("");
  const pending = ref(false);
  const error = ref<string | null>(null);

  let refreshId = 0;

  async function refresh(): Promise<void> {
    const room = media.room;
    if (!room) return;

    const current = ++refreshId;

    try {
      const { Room } = await import("livekit-client");
      const devices = await Room.getLocalDevices("audioinput", false);

      if (media.room !== room || current !== refreshId) return;

      microphones.value = devices.filter((device) => device.deviceId);
      selectedId.value = room.getActiveDevice("audioinput") ?? "";
    } catch {
      if (media.room === room && current === refreshId) {
        error.value = "Не удалось получить список микрофонов.";
      }
    }
  }

  async function selectMicrophone(deviceId: string): Promise<void> {
    const room = media.room;

    if (
      !room ||
      media.status !== "ready" ||
      !deviceId ||
      pending.value ||
      voice.microphonePending
    ) {
      return;
    }

    pending.value = true;
    error.value = null;

    try {
      const success = await room.switchActiveDevice("audioinput", deviceId);

      if (media.room !== room) return;

      if (success) {
        media.preferredMicrophoneId = deviceId;
      } else {
        error.value = "Не удалось переключить микрофон.";
      }

      await refresh();
    } catch {
      if (media.room === room) {
        error.value =
          "Не удалось выбрать микрофон. Проверьте, что он подключён.";
        await refresh();
      }
    } finally {
      if (media.room === room) {
        pending.value = false;
      }
    }
  }

  watch(
    () => media.room,
    (room, _, onCleanup) => {
      refreshId += 1;
      microphones.value = [];
      selectedId.value = "";
      pending.value = false;
      error.value = null;

      if (!room) return;

      const update = () => {
        void refresh();
      };

      const events = [
        "connected",
        "mediaDevicesChanged",
        "activeDeviceChanged",
        "localTrackPublished",
      ] as const;

      for (const event of events) {
        room.on(event, update);
      }

      update();

      onCleanup(() => {
        refreshId += 1;

        for (const event of events) {
          room.off(event, update);
        }
      });
    },
    { immediate: true, flush: "sync" },
  );

  return { microphones, selectedId, pending, error, selectMicrophone };
});
