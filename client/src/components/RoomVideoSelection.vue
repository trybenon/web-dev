<script setup lang="ts">
import { useTemplateRef } from "vue";

const fileInput = useTemplateRef<HTMLInputElement>("fileInput");

const emit = defineEmits<{
  "select-file": [file: File];
  "select-demo": [];
}>();

function handleFileChange(event: Event): void {
  const input = event.currentTarget;
  if (!(input instanceof HTMLInputElement)) return;

  const file = input.files?.[0];
  if (file) emit("select-file", file);

  input.value = "";
}

function handleDrop(event: DragEvent): void {
  const file = event.dataTransfer?.files[0];
  if (file) emit("select-file", file);
}
</script>

<template>
  <div
    class="room-video-selection"
    @dragover.prevent
    @drop.prevent="handleDrop"
  >
    <h2>Выберите видео</h2>

    <div class="room-video-selection-actions">
      <el-button native-type="button" @click="fileInput?.click()">
        Выбрать файл
      </el-button>

      <el-button native-type="button" @click="emit('select-demo')">
        Смотреть демо
      </el-button>
    </div>

    <p>Или перетащите видео сюда</p>

    <input
      ref="fileInput"
      type="file"
      accept="video/*"
      hidden
      @change="handleFileChange"
    />
  </div>
</template>

<style scoped>
.room-video-selection {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 12px;
  padding: 12px;
}

.room-view-mobile .room-video-selection-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
}

.room-view-mobile .room-video-selection-actions .el-button {
  min-height: 44px;
  margin: 0;
  font-size: 16px;
}

@media (pointer: coarse) {
  .room-video-selection p {
    display: none;
  }
}
</style>
