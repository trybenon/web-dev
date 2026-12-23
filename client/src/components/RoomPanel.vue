<script setup lang="ts">
import { ref, useTemplateRef, watch } from "vue";

const props = defineProps<{
  mobile: boolean;
  title: string;
  keepMounted?: boolean;
}>();
const open = defineModel<boolean>({ required: true });
const drawerContent = useTemplateRef<HTMLDivElement>("drawerContent");
const viewportStyle = ref<{ height: string; top: string }>();

watch(
  () => props.mobile && open.value,
  (visible, _, onCleanup) => {
    const viewport = window.visualViewport;
    if (!visible || !viewport) return;

    function resize() {
      if (!viewport) return;
      viewportStyle.value = {
        height: `${viewport.height}px`,
        top: `${viewport.offsetTop}px`,
      };
    }

    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    onCleanup(() => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    });
  },
  { immediate: true },
);
</script>

<template>
  <el-drawer
    v-if="mobile"
    v-model="open"
    class="room-panel"
    :style="viewportStyle"
    :title="title"
    :with-header="false"
    size="min(92vw, 400px)"
  >
    <div ref="drawerContent" class="room-panel-content" />
  </el-drawer>
  <Teleport :to="drawerContent ?? 'body'" :disabled="!mobile || !drawerContent">
    <slot v-if="open || keepMounted" />
  </Teleport>
</template>

<style>
.el-drawer.room-panel {
  --el-drawer-padding-primary: 0;

  padding: env(safe-area-inset-top) env(safe-area-inset-right)
    env(safe-area-inset-bottom) 0;
  text-align: start;
}

.room-panel-content {
  height: 100%;
}
</style>
