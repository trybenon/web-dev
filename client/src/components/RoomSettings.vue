<script setup lang="ts">
import type { RoomView, SourceView } from "../sync";
import ParticipantList from "./ParticipantList.vue";
import AudioDeviceSettings from "./AudioDeviceSettings.vue";
import soundIcon from "../assets/room/soundIcon.svg";
import soundOffIcon from "../assets/room/soundOffIcon.svg";
import { useVoiceStore } from "../livekit/voice";

const voice = useVoiceStore();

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

      <button
        type="button"
        class="room-settings-sound"
        :aria-label="
          volume === 0 ? 'Включить звук видео' : 'Выключить звук видео'
        "
        @click="emit('toggleVolume')"
      >
        <img :src="volume === 0 ? soundOffIcon : soundIcon" alt="" />
      </button>

      <div class="room-settings-volume-control">
        <el-slider
          class="room-settings-volume-slider"
          aria-label="Громкость видео"
          :model-value="volume"
          :show-tooltip="false"
          @update:model-value="updateVolume"
          @change="commitVolume"
        />

        <div class="room-settings-volume-guide" aria-hidden="true">
          <span
            class="room-settings-volume-tip"
            :style="{ insetInlineStart: `${volume}%` }"
          >
            {{ volume }}%
          </span>
        </div>
      </div>
    </div>
    <div class="room-settings-volume room-settings-voices">
      <span>Громкость чата</span>
      <button
        type="button"
        class="room-settings-sound"
        :aria-label="
          voice.voicesVolume === 0
            ? 'Включить звук чата'
            : 'Выключить звук чата'
        "
        :aria-pressed="voice.voicesVolume === 0"
        @click="voice.toggleVoicesVolume()"
      >
        <img
          :src="voice.voicesVolume === 0 ? soundOffIcon : soundIcon"
          alt=""
        />
      </button>
      <div class="room-settings-volume-control">
        <el-slider
          class="room-settings-volume-slider"
          aria-label="Громкость чата"
          :model-value="voice.voicesVolume"
          :min="0"
          :max="100"
          :show-tooltip="false"
          @update:model-value="updateVoicesVolume"
        />

        <div class="room-settings-volume-guide" aria-hidden="true">
          <span
            class="room-settings-volume-tip"
            :style="{ insetInlineStart: `${voice.voicesVolume}%` }"
          >
            {{ voice.voicesVolume }}%
          </span>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped src="../styles/components/RoomSettings.css"></style>
