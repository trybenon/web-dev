<script setup lang="ts">
defineProps<{ label: string }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <el-button
    class="room-panel-close"
    text
    :aria-label="label"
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
</template>

<style scoped>
.room-panel-close {
  width: 28px;
  height: 28px;
  margin-bottom: 6px;
  padding: 0;
  border-radius: 8px;
  color: var(--accent);
}

.room-panel-close svg {
  display: block;
}

.room-view-mobile .room-panel-close {
  position: absolute;
  inset: 12px 12px auto auto;
  width: 44px;
  height: 44px;
  margin: 0;
}
</style>
