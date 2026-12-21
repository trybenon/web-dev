<script setup lang="ts">
import { computed } from "vue";
import type { RoomView, SourceView } from "../sync";
import { peerStatus } from "./peer-status";

const props = defineProps<{
  peers: RoomView["peers"];
  you: RoomView["you"];
  source?: SourceView;
}>();

const participants = computed(() =>
  props.peers.map((peer) => {
    const check = props.source?.checks.find(
      (item) => item.peerId === peer.peerId,
    );
    let sourceStatus: string | null = null;
    if (props.source?.source) {
      sourceStatus = "Ещё не сверял";
      if (check) sourceStatus = check.ok ? "Файл совпал" : "Другой файл";
    }
    return {
      peer,
      status: peerStatus(peer)?.label,
      sourceStatus,
      mismatch: check?.ok === false,
    };
  }),
);
</script>

<template>
  <h2 class="participant-list-title">Участники</h2>

  <ul class="participant-list">
    <li
      v-for="{ peer, status, sourceStatus, mismatch } in participants"
      :key="peer.peerId"
      class="participant-list-row"
    >
      <span>
        {{ peer.name }}<template v-if="peer.peerId === you"> (вы)</template>
      </span>
      <span class="participant-list-states">
        <span v-if="status" class="participant-list-status">{{ status }}</span>
        <span
          v-if="sourceStatus"
          class="participant-list-source"
          :class="{ 'participant-list-mismatch': mismatch }"
        >
          <svg
            v-if="mismatch"
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="6" stroke="currentColor" />
            <path d="M7 3.5V7.5" stroke="currentColor" stroke-linecap="round" />
            <circle cx="7" cy="10" r="0.7" fill="currentColor" />
          </svg>
          {{ sourceStatus }}
        </span>
      </span>
    </li>
  </ul>
</template>

<style scoped src="../styles/components/ParticipantList.css"></style>
