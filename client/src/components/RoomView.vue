<script setup lang="ts">
import { ElMessage } from "element-plus";
import { captureException } from "@sentry/vue";
import type { PlayerBridge, RoomView } from "../sync";
import RoomSettings from "./RoomSettings.vue";
import {
  ref,
  onMounted,
  useTemplateRef,
  watch,
  onBeforeUnmount,
  computed,
} from "vue";
import settingsIcon from "../assets/room/settingsIcon.svg";
import inviteIcon from "../assets/room/inviteIcon.svg";
import exitIcon from "../assets/room/exitIcon.svg";
import exitIconRed from "../assets/room/exitIconRed.svg";
import playIcon from "../assets/room/playIcon.svg";
import pauseIcon from "../assets/room/pauseIcon.svg";
import rewindLeftIcon from "../assets/room/rewindLeftIcon.svg";
import rewindRightIcon from "../assets/room/rewindRightIcon.svg";
import exitFullScreenIcon from "../assets/room/exitFullscreenIcon.svg";
import fullscreenIcon from "../assets/room/fullscreenIcon.svg";
import { useRoomStore } from "../useRoomStore.ts";

const emit = defineEmits<{ leave: [] }>();
const props = defineProps<{ room: RoomView | null }>();

const pendingSeek = ref<number | null>(null);
const displayedSeconds = computed(
  () => seekPreview.value ?? pendingSeek.value ?? currentSeconds.value,
);

const demoUrl = "/media/demo.webm";
const demoLoadFailed = ref(false);
const settingsOpen = ref(false);
const roomStore = useRoomStore();
const video = useTemplateRef<HTMLVideoElement>("video");
const videoScreen = useTemplateRef<HTMLDivElement>("videoScreen");
const isFullScreen = ref(false);

function updateFullScreenState() {
  isFullScreen.value = document.fullscreenElement == videoScreen.value;
}

async function toggleFullScreen(): Promise<void> {
  const screen = videoScreen.value;
  if (!screen) return;

  const exiting = document.fullscreenElement === screen;

  if (!exiting && !document.fullscreenEnabled) {
    ElMessage.warning("Полноэкранный режим недоступен");
    return;
  }

  try {
    if (exiting) {
      await document.exitFullscreen();
    } else {
      await screen.requestFullscreen();
    }
  } catch (error) {
    captureException(error);
    ElMessage.error({
      message: exiting
        ? "Не удалось выйти из полноэкранного режима"
        : "Не удалось открыть полноэкранный режим",
      appendTo: document.fullscreenElement === screen ? screen : document.body,
    });
  }
}

function seekBySeconds(seconds: number) {
  roomStore.seekBy(seconds * 1000, durationSeconds.value * 1000);
}

function handleVideoDoubleClick(event: MouseEvent) {
  if (!videoScreen.value) return;
  const rect = videoScreen.value.getBoundingClientRect();
  const mid = rect.left + rect.width / 2;
  if (event.clientX >= mid) {
    seekBySeconds(15);
  } else {
    seekBySeconds(-15);
  }
}

const areControlsVisible = ref(false);

let controlsTimeout: number | undefined;
function showControls() {
  areControlsVisible.value = true;
  window.clearTimeout(controlsTimeout);
  controlsTimeout = window.setTimeout(() => {
    areControlsVisible.value = false;
  }, 1000);
}

const videoVolume = ref(100);
let lastAudibleVolume = 100;

function setVideoVolume(value: number): void {
  videoVolume.value = value;

  if (video.value) {
    video.value.volume = value / 100;
  }
}

function rememberVideoVolume(value: number): void {
  if (value > 0) {
    lastAudibleVolume = value;
  }
}

function toggleVideoVolume(): void {
  if (videoVolume.value === 0) {
    setVideoVolume(lastAudibleVolume);
  } else {
    rememberVideoVolume(videoVolume.value);
    setVideoVolume(0);
  }
}
const playback = computed(() => roomStore.state.playback);
const isPaused = computed(() => playback.value?.status === "paused");
const hold = computed(() => roomStore.state.hold);
const showHoldNotice = ref(false);
const secondsLeft = ref(0);
const pauseAuthor = ref("");

watch(
  [
    () => props.room?.roomId,
    () => playback.value?.rev,
    () => (hold.value?.waitingFor.length ? hold.value.deadline : undefined),
  ],
  ([roomId, , deadline], _, onCleanup) => {
    showHoldNotice.value = false;
    if (!roomId || deadline === undefined) return;

    const updateCountdown = () => {
      secondsLeft.value = Math.max(
        0,
        Math.ceil((deadline - roomStore.serverNow()) / 1000),
      );
    };

    let countdownTimer: number | undefined;
    const delayTimer = window.setTimeout(() => {
      updateCountdown();
      showHoldNotice.value = true;
      countdownTimer = window.setInterval(updateCountdown, 250);
    }, 200);

    onCleanup(() => {
      window.clearTimeout(delayTimer);
      window.clearInterval(countdownTimer);
    });
  },
  { immediate: true },
);

watch(
  () => roomStore.state,
  (next, previous) => {
    const { room, playback } = next;

    if (
      !room ||
      room.roomId !== previous.room?.roomId ||
      playback?.status !== "paused"
    ) {
      pauseAuthor.value = "";
      return;
    }

    if (previous.playback && previous.playback.status !== "paused") {
      pauseAuthor.value =
        room.peers.find((peer) => peer.peerId === playback.setBy)?.name ?? "";
    }
  },
  { flush: "sync" },
);

const playbackNotice = computed(() => {
  const currentHold = hold.value;
  if (showHoldNotice.value && currentHold?.waitingFor.length) {
    const names = props.room?.peers
      .filter((peer) => currentHold.waitingFor.includes(peer.peerId))
      .map((peer) => peer.name)
      .join(", ");

    return names ? `Ждём: ${names}` : "Ждём участников";
  }

  if (pauseAuthor.value) return `${pauseAuthor.value} поставил(а) паузу`;

  if (playback.value?.status === "paused" && playback.value.setBy !== null) {
    return "Видео на паузе";
  }

  return "";
});

const durationSeconds = ref(0);
const currentSeconds = ref(0);
const seekPreview = ref<number | null>(null);

function updateTimeline(): void {
  const element = video.value;
  if (!element) return;

  durationSeconds.value = Number.isFinite(element.duration)
    ? element.duration
    : 0;
  currentSeconds.value = element.currentTime;
  if (
    pendingSeek.value !== null &&
    Math.abs(currentSeconds.value - pendingSeek.value) <= 0.05
  ) {
    pendingSeek.value = null;
  }
}

function handleDemoError(): void {
  const mediaError = video.value?.error;
  if (!mediaError || mediaError.code === mediaError.MEDIA_ERR_ABORTED) {
    return;
  }

  demoLoadFailed.value = true;
  captureException(new Error("Не удалось загрузить демо-видео"));
}

function previewSeek(event: Event): void {
  seekPreview.value = (event.currentTarget as HTMLInputElement).valueAsNumber;
}

function commitSeek(event: Event): void {
  const seconds = (event.currentTarget as HTMLInputElement).valueAsNumber;
  pendingSeek.value = seconds;
  seekPreview.value = null;
  roomStore.seek(Math.round(seconds * 1000));
  updateTimeline();
}

const seekPointer = ref<{ id: number; slider: HTMLInputElement }>();

function startSeekPointer(event: PointerEvent): void {
  const slider = event.currentTarget;
  if (event.button !== 0 || !(slider instanceof HTMLInputElement)) return;

  seekPointer.value = { id: event.pointerId, slider };
}

function releaseSeekFocus(event: PointerEvent): void {
  const pointer = seekPointer.value;
  if (!pointer || pointer.id !== event.pointerId) return;

  seekPointer.value = undefined;
  pointer.slider.blur();
  videoScreen.value?.blur();
  showControls();
}

function releaseScreenClickFocus(event: MouseEvent): void {
  if (event.detail > 0) videoScreen.value?.blur();
}

function togglePlayback(): void {
  if (!playback.value) return;

  if (isPaused.value) {
    roomStore.play();
  } else {
    roomStore.pause();
  }
}

function handleSpace(event: KeyboardEvent): void {
  if (
    !props.room ||
    !playback.value ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  ) {
    return;
  }

  const target = event.target;
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest("button, input, select, textarea, a"))
  ) {
    return;
  }
  if (event.code === "KeyF") {
    if (!event.repeat) toggleFullScreen();
  }

  if (event.code === "KeyJ" || event.code === "ArrowLeft") {
    showControls();
    if (!event.repeat) seekBySeconds(-15);
  }

  if (event.code === "KeyL" || event.code === "ArrowRight") {
    showControls();
    if (!event.repeat) seekBySeconds(15);
  }

  if (event.code === "Space") {
    event.preventDefault();
    showControls();
    if (!event.repeat) togglePlayback();
  }
}

function formatTime(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

let bridge: PlayerBridge | undefined;

function attachPlayer() {
  if (video.value && !bridge) {
    bridge = roomStore.attachPlayer(video.value);
  }
}

function unlockPlayer() {
  attachPlayer();
  void bridge?.unlock();
}

function detachPlayer() {
  bridge?.dispose();
  bridge = undefined;
  if (video.value && !video.value.paused) video.value.pause();
}

onMounted(() => {
  attachPlayer();
  document.addEventListener("fullscreenchange", updateFullScreenState);
  window.addEventListener("keydown", handleSpace);
  window.addEventListener("pointerup", releaseSeekFocus);
  window.addEventListener("pointercancel", releaseSeekFocus);
});

onBeforeUnmount(() => {
  document.removeEventListener("fullscreenchange", updateFullScreenState);
  window.removeEventListener("keydown", handleSpace);
  detachPlayer();
  window.removeEventListener("pointerup", releaseSeekFocus);
  window.removeEventListener("pointercancel", releaseSeekFocus);
});

watch(
  () => props.room,
  (room, previousRoom) => {
    if (!room && previousRoom) {
      settingsOpen.value = false;
      seekPreview.value = null;
      detachPlayer();
    }
  },
);

defineExpose({ unlockPlayer });
async function copyInvite() {
  if (!props.room) return;
  const url = new URL("/", window.location.origin);
  url.searchParams.set("room", props.room.roomId);

  try {
    await navigator.clipboard.writeText(url.href);
    ElMessage.success("Ссылка скопирована");
  } catch {
    ElMessage.error("Не удалось скопировать ссылку");
  }
}
</script>

<template>
  <section
    class="room-view"
    :class="{ 'room-view-with-settings': settingsOpen }"
  >
    <div class="room-view-main">
      <div
        class="room-view-screen"
        tabindex="0"
        role="group"
        aria-label="Видеоплеер"
        ref="videoScreen"
        @mousemove="showControls"
        @click="releaseScreenClickFocus"
        :class="{
          'room-view-screen-controls-visible':
            areControlsVisible || seekPointer !== undefined,
        }"
      >
        <video
          ref="video"
          class="room-view-video"
          :src="demoUrl"
          preload="auto"
          playsinline
          @durationchange="updateTimeline"
          @timeupdate="updateTimeline"
          @seeked="updateTimeline"
          @dblclick="handleVideoDoubleClick"
          @error="handleDemoError"
          @loadeddata="demoLoadFailed = false"
        />

        <p
          v-if="room"
          class="room-view-demo-credit"
          aria-label="Демонстрационный ролик"
        >
          Grand Theft Auto VI Launch Trailer ·
          <a href="https://www.rockstargames.com/VI/launch-trailer"
            >Rockstar Games</a
          >
        </p>

        <div v-if="room" class="room-view-player-controls">
          <div class="room-view-player-buttons">
            <button
              type="button"
              class="room-view-player-button room-view-player-skip"
              aria-label="Назад на 15 секунд"
              :disabled="!playback || durationSeconds === 0"
              @click="seekBySeconds(-15)"
              @mousedown.prevent
            >
              <img :src="rewindLeftIcon" alt="" />
            </button>

            <button
              type="button"
              class="room-view-player-button"
              :aria-label="isPaused ? 'Играть' : 'Пауза'"
              :disabled="!playback"
              @click="togglePlayback"
              @mousedown.prevent
            >
              <img :src="isPaused ? playIcon : pauseIcon" alt="" />
            </button>

            <button
              type="button"
              class="room-view-player-button room-view-player-skip"
              aria-label="Вперёд на 15 секунд"
              :disabled="!playback || durationSeconds === 0"
              @click="seekBySeconds(15)"
              @mousedown.prevent
            >
              <img :src="rewindRightIcon" alt="" />
            </button>
          </div>

          <div class="room-view-timeline">
            <input
              class="room-view-seek"
              type="range"
              aria-label="Позиция видео"
              min="0"
              :max="durationSeconds"
              step="0.1"
              :value="displayedSeconds"
              :disabled="!playback || durationSeconds === 0"
              @input="previewSeek"
              @change="commitSeek"
              @pointercancel="seekPreview = null"
              @pointerdown="startSeekPointer"
            />
            <span class="room-view-time">
              {{ formatTime(displayedSeconds) }} /
              {{ formatTime(durationSeconds) }}
            </span>
            <button
              type="button"
              @click="toggleFullScreen"
              class="room-view-fullscreen"
              :aria-label="
                isFullScreen
                  ? 'Свернуть полноэкраный режим'
                  : 'Войти в полноэкранный режим'
              "
              @mousedown.prevent
            >
              <img
                :src="isFullScreen ? exitFullScreenIcon : fullscreenIcon"
                alt=""
              />
            </button>
          </div>
        </div>

        <p v-if="demoLoadFailed" class="room-view-playback-notice" role="alert">
          Не удалось загрузить демо-видео
        </p>

        <p
          v-if="playbackNotice"
          class="room-view-playback-notice"
          role="status"
        >
          {{ playbackNotice }}
          <span v-if="showHoldNotice && hold" aria-hidden="true">
            · до {{ secondsLeft }} с
          </span>
        </p>
      </div>

      <div class="room-view-toolbar">
        <div class="room-view-toolbar-left">
          <el-tooltip
            content="Выйти"
            placement="top"
            :show-arrow="false"
            popper-class="room-toolbar-tooltip"
          >
            <el-button
              class="room-view-action"
              aria-label="Выйти из комнаты"
              @click="emit('leave')"
            >
              <img :src="exitIcon" class="room-view-exit-icon" alt="" />
              <img :src="exitIconRed" class="room-view-exit-icon-red" alt="" />
            </el-button>
          </el-tooltip>

          <el-tooltip
            content="Скопировать ссылку"
            placement="top"
            :show-arrow="false"
            popper-class="room-toolbar-tooltip"
          >
            <el-button
              class="room-view-action"
              aria-label="Скопировать ссылку"
              @click="copyInvite"
            >
              <img :src="inviteIcon" alt="" />
            </el-button>
          </el-tooltip>
        </div>

        <el-tooltip
          content="Настройки"
          placement="top"
          :show-arrow="false"
          popper-class="room-toolbar-tooltip"
        >
          <span class="room-view-action-trigger">
            <el-button
              class="room-view-action"
              :class="{ 'room-view-action-open': settingsOpen }"
              aria-label="Настройки"
              :aria-expanded="settingsOpen"
              @click="settingsOpen = !settingsOpen"
            >
              <img :src="settingsIcon" alt="" />
            </el-button>
          </span>
        </el-tooltip>
      </div>
    </div>

    <RoomSettings
      v-if="settingsOpen && room"
      :room="room"
      @close="settingsOpen = false"
      :volume="videoVolume"
      @volume-change="setVideoVolume"
      @toggle-volume="toggleVideoVolume"
      @volume-commit="rememberVideoVolume"
    />
  </section>
</template>

<style scoped src="../styles/components/RoomView.css"></style>
