<script setup lang="ts">
defineProps<{ mobile: boolean; title: string }>();
const open = defineModel<boolean>({ required: true });
</script>

<template>
  <el-drawer
    v-if="mobile"
    v-model="open"
    class="room-panel"
    :title="title"
    :with-header="false"
    size="min(92vw, 400px)"
    destroy-on-close
  >
    <slot />
  </el-drawer>
  <slot v-else-if="open" />
</template>

<style>
.el-drawer.room-panel {
  --el-drawer-padding-primary: 0;

  padding: env(safe-area-inset-top) env(safe-area-inset-right)
    env(safe-area-inset-bottom) 0;
  text-align: start;
}
</style>
