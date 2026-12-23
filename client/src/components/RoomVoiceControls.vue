<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { useMediaConnection } from "../livekit/connection.ts";
import { useVoiceStore } from "../livekit/voice";
import { track } from "../analytics";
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
const microphoneBusy = computed(
  () => media.status !== "ready" || voice.microphonePending || devices.pending,
);
const microphoneNotice = ref<{ message: string; type: "success" | "error" }>();
const noticeTarget = shallowRef<HTMLElement>();
let noticeTimeout: ReturnType<typeof setTimeout> | undefined;

function updateNoticeTarget(): void {
  const fullscreen = document.fullscreenElement;
  noticeTarget.value =
    fullscreen instanceof HTMLElement ? fullscreen : document.body;
}

function showMicrophoneMessage(
  message: string,
  type: "success" | "error",
): void {
  if (!noticeTarget.value) return;
  microphoneNotice.value = { message, type };
  clearTimeout(noticeTimeout);
  noticeTimeout = setTimeout(() => {
    microphoneNotice.value = undefined;
  }, 3000);
}

async function toggleMicrophone(fromKeyboard = false): Promise<void> {
  if (microphoneBusy.value) return;
  const enabled = !voice.microphoneEnabled;
  if (await voice.setMicrophoneEnabled(enabled)) {
    if (enabled) track("mic_enabled");
    showMicrophoneMessage(
      enabled ? "Микрофон включён" : "Микрофон выключен",
      "success",
    );
  } else if (fromKeyboard && voice.microphoneError) {
    showMicrophoneMessage(voice.microphoneError, "error");
  }
}

function handleMicrophoneKey(event: KeyboardEvent): void {
  if (
    event.code !== "KeyM" ||
    event.defaultPrevented ||
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey ||
    microphoneBusy.value
  )
    return;

  const target = event.target;
  if (
    target instanceof Element &&
    (target.closest("input, textarea, select") ||
      (target instanceof HTMLElement && target.isContentEditable))
  )
    return;

  event.preventDefault();
  void toggleMicrophone(true);
}

watch(
  () => voice.microphoneRestored,
  (restored) => {
    if (restored)
      showMicrophoneMessage("Связь восстановлена, микрофон включён", "success");
  },
);
onMounted(() => {
  updateNoticeTarget();
  window.addEventListener("keydown", handleMicrophoneKey);
  document.addEventListener("fullscreenchange", updateNoticeTarget);
});
onUnmounted(() => {
  window.removeEventListener("keydown", handleMicrophoneKey);
  document.removeEventListener("fullscreenchange", updateNoticeTarget);
  clearTimeout(noticeTimeout);
  noticeTarget.value = undefined;
});
</script>

<template>
  <div class="room-voice-controls">
    <Teleport v-if="microphoneNotice && noticeTarget" :to="noticeTarget">
      <el-alert
        class="room-voice-notice"
        :class="{
          'room-voice-notice-error': microphoneNotice.type === 'error',
        }"
        :type="microphoneNotice.type"
        :title="microphoneNotice.message"
        :closable="false"
        show-icon
      />
    </Teleport>

    <el-tooltip
      :content="microphoneAction"
      placement="top"
      :show-arrow="false"
      :trigger-keys="[]"
      popper-class="room-toolbar-tooltip"
    >
      <span class="room-voice-microphone-trigger">
        <button
          class="room-voice-microphone"
          type="button"
          :disabled="microphoneBusy"
          aria-keyshortcuts="M"
          :aria-pressed="voice.microphoneEnabled"
          :aria-label="microphoneAction"
          :aria-busy="voice.microphonePending"
          @mousedown.prevent
          @click="toggleMicrophone()"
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
