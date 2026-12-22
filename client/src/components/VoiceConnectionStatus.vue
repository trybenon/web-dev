<script setup lang="ts">
import { computed } from "vue";
import { useMediaConnection } from "../livekit/connection";
import { useRoomStore } from "../useRoomStore";

const media = useMediaConnection();
const roomStore = useRoomStore();
const canRetry = computed(
  () =>
    media.status === "failed" &&
    !!roomStore.room &&
    roomStore.connection === "online",
);
const errorText = computed(() => {
  switch (media.error?.code) {
    case "not_joined":
      return "Потеряна связь с комнатой. Голосовое подключение недоступно.";
    case "rate_limited":
      return "Слишком много попыток подключения. Попробуйте чуть позже.";
    default:
      return "Не удалось подключиться к голосовой связи. Попробуйте ещё раз.";
  }
});

function retry(): void {
  if (canRetry.value) void media.connect();
}
</script>

<template>
  <div v-if="media.status === 'failed'" class="voice-connection-status">
    <p class="voice-connection-error" role="alert">{{ errorText }}</p>
    <el-button
      size="small"
      native-type="button"
      :disabled="!canRetry"
      @click="retry"
    >
      Повторить подключение
    </el-button>
    <p v-if="roomStore.connection !== 'online'" class="voice-connection-hint">
      Дождитесь восстановления связи с комнатой.
    </p>
  </div>
  <p
    v-else-if="media.status === 'connecting' || media.status === 'reconnecting'"
    class="voice-connection-status"
    role="status"
  >
    {{
      media.status === "connecting"
        ? "Подключаем голосовую связь…"
        : "Восстанавливаем голосовую связь…"
    }}
  </p>
</template>

<style scoped src="../styles/components/VoiceConnectionStatus.css"></style>
