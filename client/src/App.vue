<script setup lang="ts">
import { useRoomStore } from "./useRoomStore.ts";
import RoomEntryForm from "./components/RoomEntryForm.vue";
import RoomView from "./components/RoomView.vue";
import { useMediaConnection } from "./livekit/connection.ts";
import { ref, useTemplateRef, watch } from "vue";
import { hasSavedSession, takeSavedSession } from "./room-session.ts";
import { needsAnalyticsConsent, setAnalyticsConsent } from "./analytics";

const roomStore = useRoomStore();
const showAnalyticsBanner = ref(needsAnalyticsConsent());

function chooseAnalytics(consent: "accepted" | "rejected"): void {
  setAnalyticsConsent(consent);
  showAnalyticsBanner.value = false;
}
// сам подключается к LiveKit после входа в комнату и отключается при выходе
const media = useMediaConnection();
const roomView = useTemplateRef<InstanceType<typeof RoomView>>("roomView");

/** Комната в адресе страницы: форма входа берёт её оттуда. */
function setRoomInUrl(roomId: string | null): void {
  const url = new URL(window.location.href);
  if (roomId === null) url.searchParams.delete("room");
  else url.searchParams.set("room", roomId);
  window.history.replaceState(window.history.state, "", url);
}

function leaveRoom(): void {
  setRoomInUrl(null);
  media.disconnect();
  roomStore.leaveRoom();
}

/** Страницу перезагрузили в комнате: возвращаемся сами, без формы. */
const returning = ref(hasSavedSession());
const savedName = ref("");
const roomGone = ref(false);

async function returnToRoom(): Promise<void> {
  const saved = await takeSavedSession();
  if (!saved) {
    returning.value = false;
    return;
  }
  savedName.value = saved.name;
  setRoomInUrl(saved.roomId);
  if (saved.returnable) roomStore.returnToRoom(saved);
  else returning.value = false;
}
if (returning.value) void returnToRoom();

watch(
  () => [roomStore.room, roomStore.error] as const,
  ([room, error]) => {
    if (!returning.value || (!room && !error)) return;
    returning.value = false;
    if (room || error?.code !== "room_not_found") return;
    // комнату закрыли, пока нас не было: предлагаем создать новую
    roomGone.value = true;
    setRoomInUrl(null);
  },
);
</script>

<template>
  <main>
    <p v-if="returning && !roomStore.room" class="room-returning" role="status">
      Возвращаемся в комнату…
    </p>
    <RoomEntryForm
      v-else-if="!roomStore.room"
      :initial-name="savedName"
      :room-gone="roomGone"
      @before-enter="roomView?.unlockPlayer()"
    />
    <RoomView
      v-show="roomStore.room !== null"
      ref="roomView"
      :room="roomStore.room"
      @leave="leaveRoom"
    />
    <aside
      v-if="showAnalyticsBanner"
      class="analytics-banner"
      aria-label="Настройки аналитики"
    >
      <p>
        С вашего разрешения мы используем Яндекс Метрику и файлы cookie, чтобы
        понять, какими функциями сайта пользуются зрители.
      </p>
      <div class="analytics-banner-actions">
        <el-button @click="chooseAnalytics('rejected')">Отклонить</el-button>
        <el-button type="primary" @click="chooseAnalytics('accepted')">
          Разрешить аналитику
        </el-button>
      </div>
    </aside>
  </main>
</template>

<style scoped>
.room-returning {
  display: grid;
  min-height: 100svh;
  margin: 0;
  place-items: center;
}
.analytics-banner {
  position: fixed;
  z-index: 20;
  right: 1rem;
  bottom: 1rem;
  left: 1rem;
  max-width: 32rem;
  margin-inline: auto;
  padding: 1rem;
  border: 1px solid #625a87;
  border-radius: 0.75rem;
  background: #222032;
  color: #fff;
}

.analytics-banner p {
  margin: 0 0 0.75rem;
  text-align: center;
}

.analytics-banner-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
}

.analytics-banner-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
</style>
