<script setup lang="ts">
import type { RoomView, SourceView } from "../sync";
import ParticipantList from "./ParticipantList.vue";
import AudioDeviceSettings from "./AudioDeviceSettings.vue";
import VolumeControl from "./VolumeControl.vue";
import { useVoiceStore } from "../livekit/voice";
import { useMovieDucking } from "../audio/ducking";

const voice = useVoiceStore();
const ducking = useMovieDucking();

function updateVoicesVolume(value: number | number[]): void {
  if (typeof value === "number") {
    voice.voicesVolume = value;
  }
}

defineProps<{ room: RoomView; volume: number; source?: SourceView }>();

const emit = defineEmits<{
  close: [];
  volumeChange: [value: number];
  volumeCommit: [value: number];
  toggleVolume: [];
}>();

function updateVolume(value: number | number[]): void {
  if (typeof value === "number") emit("volumeChange", value);
}

function commitVolume(value: number | number[]): void {
  if (typeof value === "number") emit("volumeCommit", value);
}
</script>

<template>
  <aside class="room-settings" aria-label="Настройки комнаты">
    <el-button
      class="room-settings-close"
      text
      aria-label="Закрыть настройки"
      @click="emit('close')"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M3.5 3.5l9 9m0-9l-9 9"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        />
      </svg>
    </el-button>

    <ParticipantList :peers="room.peers" :you="room.you" :source="source" />
    <AudioDeviceSettings />
    <div class="room-settings-volume">
      <span>Громкость видео</span>

      <VolumeControl
        :model-value="volume"
        label="Громкость видео"
        sound-label="звук видео"
        @update:model-value="updateVolume"
        @change="commitVolume"
        @toggle="emit('toggleVolume')"
      />
    </div>
    <div class="room-settings-volume room-settings-voices">
      <span>Громкость чата</span>
      <VolumeControl
        :model-value="voice.voicesVolume"
        label="Громкость чата"
        sound-label="звук чата"
        @update:model-value="updateVoicesVolume"
        @toggle="voice.toggleVoicesVolume()"
      />
    </div>
    <label class="room-settings-ducking">
      <span>Приглушать фильм при разговоре</span>
      <el-switch
        v-model="ducking.enabled"
        class="room-settings-ducking-switch"
        aria-label="Приглушать фильм при разговоре"
      />
    </label>
  </aside>
</template>

<style scoped src="../styles/components/RoomSettings.css"></style>
