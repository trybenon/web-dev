<script setup lang="ts">
/**
 * Кнопки восстановления поверх плеера. Одна строка, одно действие:
 * - мой контур сдался → «Синхронизироваться заново»;
 * - комната играет, а кто-то отстал → «Подождать».
 * Сам компонент ничего не отправляет: только emit, команды шлёт RoomPlayer.
 */
import { computed } from "vue";
import type { RoomView, SourceView, SyncHealth } from "../sync";
import { laggingPeers } from "./peer-status.ts";

const props = defineProps<{
  room: RoomView;
  source?: SourceView;
  playing: boolean;
  health: SyncHealth;
}>();
const emit = defineEmits<{ resync: []; wait: [] }>();

const lagging = computed(() =>
  props.playing ? laggingPeers(props.room, props.source) : [],
);

const laggingNames = computed(() =>
  lagging.value.map((peer) => peer.name).join(", "),
);
</script>

<template>
  <div v-if="health === 'failed'" class="sync-actions" role="alert">
    <span>Не удалось синхронизироваться</span>
    <button type="button" class="sync-actions-button" @click="emit('resync')">
      Синхронизироваться заново
    </button>
  </div>
  <div v-else-if="lagging.length" class="sync-actions" role="status">
    <span>Отстаёт: {{ laggingNames }}</span>
    <button type="button" class="sync-actions-button" @click="emit('wait')">
      Подождать
    </button>
  </div>
</template>

<style scoped src="../styles/components/SyncActions.css"></style>
