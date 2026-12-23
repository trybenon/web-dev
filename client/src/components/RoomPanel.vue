<script setup lang="ts">
import { ref, watch } from "vue";

const props = defineProps<{
  mobile: boolean;
  open: boolean;
}>();
const viewportHeight = ref<string>();

watch(
  () => props.mobile && props.open,
  (visible, _, onCleanup) => {
    const viewport = window.visualViewport;
    if (!visible || !viewport) return;

    function resize() {
      if (viewport) viewportHeight.value = `${viewport.height}px`;
    }

    resize();
    viewport.addEventListener("resize", resize);
    onCleanup(() => {
      viewport.removeEventListener("resize", resize);
      viewportHeight.value = undefined;
    });
  },
  { immediate: true },
);
</script>

<template>
  <div
    v-show="open"
    class="room-view-panel"
    :style="{ '--room-panel-viewport-height': viewportHeight }"
  >
    <slot />
  </div>
</template>
