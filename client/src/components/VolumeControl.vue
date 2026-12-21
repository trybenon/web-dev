<script setup lang="ts">
import soundIcon from "../assets/room/soundIcon.svg";
import soundOffIcon from "../assets/room/soundOffIcon.svg";

defineProps<{ modelValue: number; label: string; soundLabel: string }>();
const emit = defineEmits<{
  "update:modelValue": [value: number];
  change: [value: number];
  toggle: [];
}>();

function updateVolume(value: number | number[]): void {
  if (typeof value === "number") emit("update:modelValue", value);
}
function commitVolume(value: number | number[]): void {
  if (typeof value === "number") emit("change", value);
}
</script>

<template>
  <div class="volume-control">
    <el-tooltip
      :content="`${modelValue === 0 ? 'Включить' : 'Выключить'} ${soundLabel}`"
      placement="top"
      :show-arrow="false"
      popper-class="room-toolbar-tooltip"
    >
      <button
        type="button"
        class="volume-control-sound"
        :aria-label="`${modelValue === 0 ? 'Включить' : 'Выключить'} ${soundLabel}`"
        :aria-pressed="modelValue === 0"
        @click="emit('toggle')"
      >
        <img :src="modelValue === 0 ? soundOffIcon : soundIcon" alt="" />
      </button>
    </el-tooltip>
    <div class="volume-control-slider-wrap">
      <el-slider
        class="volume-control-slider"
        :aria-label="label"
        :model-value="modelValue"
        :min="0"
        :max="100"
        :show-tooltip="false"
        @update:model-value="updateVolume"
        @change="commitVolume"
      />
      <div class="volume-control-guide" aria-hidden="true">
        <span
          class="volume-control-tip"
          :style="{ insetInlineStart: `${modelValue}%` }"
          >{{ modelValue }}%</span
        >
      </div>
    </div>
  </div>
</template>

<style scoped src="../styles/components/VolumeControl.css"></style>
