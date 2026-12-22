<script setup lang="ts">
import { computed } from "vue";
import { useMediaConnection } from "../livekit/connection.ts";
import { useVoiceStore } from "../livekit/voice";
import { useMicrophoneDevices } from "../livekit/microphone-devices";
import microIcon from "../assets/room/microIcon.svg";
import microMuteIcon from "../assets/room/microMuteIcon.svg";
import VoiceConnectionStatus from "./VoiceConnectionStatus.vue";

const devices = useMicrophoneDevices();

const voice = useVoiceStore();

const media = useMediaConnection();
const microphoneAction = computed(() =>
  voice.microphoneEnabled ? "Выключить микрофон" : "Включить микрофон",
);
</script>

<template>
  <div class="room-voice-controls">
    <el-tooltip
      :content="microphoneAction"
      placement="top"
      :show-arrow="false"
      popper-class="room-toolbar-tooltip"
    >
      <span class="room-voice-microphone-trigger">
        <button
          class="room-voice-microphone"
          type="button"
          :disabled="
            media.status !== 'ready' ||
            voice.microphonePending ||
            devices.pending
          "
          :aria-pressed="voice.microphoneEnabled"
          :aria-label="microphoneAction"
          :aria-busy="voice.microphonePending"
          @click="voice.setMicrophoneEnabled(!voice.microphoneEnabled)"
        >
          <span v-if="voice.microphonePending" aria-hidden="true">…</span>
          <img
            v-else
            :src="voice.microphoneEnabled ? microIcon : microMuteIcon"
            width="50"
            height="50"
            alt=""
          />
        </button>
      </span>
    </el-tooltip>

    <VoiceConnectionStatus />

    <button
      v-if="media.status === 'ready' && !voice.soundEnabled"
      type="button"
      :disabled="media.status !== 'ready' || voice.soundPending"
      @click="voice.enableSound()"
    >
      {{ voice.soundPending ? "Включаем звук…" : "Включить звук" }}
    </button>

    <p v-if="voice.soundError" role="alert">
      {{ voice.soundError }}
    </p>

    <p v-if="voice.microphoneError" role="alert">
      {{ voice.microphoneError }}
    </p>
  </div>
</template>

<style scoped src="../styles/components/RoomVoiceControls.css"></style>
