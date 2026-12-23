<script setup lang="ts">
import type { RoomView, SourceView } from "../sync";
import RoomPanelClose from "./RoomPanelClose.vue";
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
    <RoomPanelClose label="Закрыть настройки" @close="emit('close')" />

    <div class="room-settings-content room-panel-scroll">
      <ParticipantList :peers="room.peers" :you="room.you" :source="source" />
      <h2 class="room-settings-title">Настройки</h2>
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
    </div>
  </aside>
</template>

<style scoped src="../styles/components/RoomSettings.css"></style>
