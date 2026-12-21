<script setup lang="ts">
import { useRoomStore } from "./useRoomStore.ts";
import RoomEntryForm from "./components/RoomEntryForm.vue";
import RoomView from "./components/RoomView.vue";
import RoomChat from "./components/RoomChat.vue";
import { useMediaConnection } from "./livekit/connection.ts";
import { useTemplateRef } from "vue";

const roomStore = useRoomStore();
// сам подключается к LiveKit после входа в комнату и отключается при выходе
useMediaConnection();
const roomView = useTemplateRef<InstanceType<typeof RoomView>>("roomView");
function leaveRoom(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("room");
  window.history.replaceState(window.history.state, "", url);

  roomStore.leaveRoom();
}
</script>

<template>
  <main>
    <RoomEntryForm
      v-if="!roomStore.room"
      @before-enter="roomView?.unlockPlayer()"
    />
    <RoomView
      v-show="roomStore.room !== null"
      ref="roomView"
      :room="roomStore.room"
      @leave="leaveRoom"
    />
    <RoomChat
      v-if="roomStore.room"
      :key="roomStore.room.roomId"
      :peers="roomStore.room.peers"
    />
  </main>
</template>
