<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch,
} from "vue";
import { ElMessage } from "element-plus";
import { captureException } from "@sentry/vue";
import { positionAt, type PlayerBridge } from "../sync";
import { useRoomStore } from "../useRoomStore";
import SyncActions from "./SyncActions.vue";
import { formatTime } from "./format-time";
import { useMovieOutput } from "../audio/useMovieOutput";
import { useVoiceStore } from "../livekit/voice";
import { useDuckedMovieVolume } from "../audio/ducking";
import playIcon from "../assets/room/playIcon.svg";
import pauseIcon from "../assets/room/pauseIcon.svg";
import rewindLeftIcon from "../assets/room/rewindLeftIcon.svg";
import rewindRightIcon from "../assets/room/rewindRightIcon.svg";
import exitFullScreenIcon from "../assets/room/exitFullscreenIcon.svg";
import fullscreenIcon from "../assets/room/fullscreenIcon.svg";

const props = defineProps<{
  src: string | undefined;
  isDemo: boolean;
  volume: number;
  interactionBlocked?: boolean;
  synchronizationEnabled?: boolean;
}>();
const emit = defineEmits<{
  "duration-change": [src: string, durationMs: number | null];
}>();

const roomStore = useRoomStore();
const room = computed(() => roomStore.room);
const controlBlocked = computed(
  () =>
    !props.src ||
    !roomStore.state.playback ||
    props.interactionBlocked ||
    props.synchronizationEnabled === false,
);
const seekBlocked = computed(
  () => controlBlocked.value || durationSeconds.value <= 0,
);
const video = useTemplateRef<HTMLVideoElement>("video");
useMovieOutput(video);
useDuckedMovieVolume(video, () => props.volume);
const mediaLoadFailed = ref(false);
const videoScreen = useTemplateRef<HTMLDivElement>("videoScreen");
const nativeFullscreen = ref(false);
const expandedPlayer = ref(false);
const isFullScreen = computed(
  () => nativeFullscreen.value || expandedPlayer.value,
);

function updateFullScreenState() {
  nativeFullscreen.value =
    !!videoScreen.value && document.fullscreenElement === videoScreen.value;
}

async function toggleFullScreen(): Promise<void> {
  const screen = videoScreen.value;
  if (!screen || !props.src) return;

  if (expandedPlayer.value) {
    expandedPlayer.value = false;
    return;
  }

  if (document.fullscreenElement === screen) {
    try {
      await document.exitFullscreen();
    } catch (error) {
      captureException(error);
      ElMessage.error({
        message: "Не удалось выйти из полноэкранного режима",
        appendTo: screen,
      });
    }
    return;
  }

  if (document.fullscreenEnabled && screen.requestFullscreen) {
    try {
      await screen.requestFullscreen();
      return;
    } catch {
      // Браузер может отклонить переход даже при доступном API.
    }
  }

  // На iPhone разворачиваем плеер в окне, сохраняя управление комнатой.
  if (props.src) expandedPlayer.value = true;
}

function seekBySeconds(seconds: number) {
  if (seekBlocked.value) return;
  roomStore.seekBy(seconds * 1000, durationSeconds.value * 1000);
}

function handleVideoDoubleClick(event: MouseEvent) {
  if (
    !videoScreen.value ||
    props.interactionBlocked ||
    props.synchronizationEnabled === false
  )
    return;
  const rect = videoScreen.value.getBoundingClientRect();
  const mid = rect.left + rect.width / 2;
  if (event.clientX >= mid) {
    seekBySeconds(15);
  } else {
    seekBySeconds(-15);
  }
}

const areControlsVisible = ref(false);
const coarsePointerQuery = window.matchMedia?.("(pointer: coarse)");
const hasCoarsePointer = ref(coarsePointerQuery?.matches ?? false);

function updateCoarsePointer(event: MediaQueryListEvent): void {
  hasCoarsePointer.value = event.matches;
}

let controlsTimeout: number | undefined;
function hideControls(): void {
  window.clearTimeout(controlsTimeout);
  areControlsVisible.value = false;
}

function showControls(event?: MouseEvent) {
  window.clearTimeout(controlsTimeout);
  // Удерживаем текущее положение предупреждения, пока его читают.
  if (
    event?.target instanceof Element &&
    event.target.closest(".room-view-source-notice")
  )
    return;
  areControlsVisible.value = true;
  const timeout = hasCoarsePointer.value ? 3000 : 1000;
  controlsTimeout = window.setTimeout(hideControls, timeout);
}

function handlePointerDown(event: PointerEvent) {
  if (event.pointerType === "touch" && areControlsVisible.value)
    showControls(event);
}

function handlePointerMove(event: PointerEvent) {
  if (event.pointerType !== "touch") showControls(event);
}

function handlePointerLeave(event: PointerEvent) {
  // Сенсорный указатель уходит сразу после тапа. Кнопки скрываются по таймеру.
  if (event.pointerType !== "touch") hideControls();
}

const playback = computed(() => roomStore.state.playback);
const isPaused = computed(() => playback.value?.status === "paused");
const hold = computed(() => roomStore.state.hold);
const showHoldNotice = ref(false);
const secondsLeft = ref(0);
const pauseAuthor = ref("");

watch(
  [
    () => room.value?.roomId,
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

const endedNotice = computed(() => {
  const commonEnd = roomStore.state.source.source?.durationMs;
  const state = playback.value;
  if (
    commonEnd != null &&
    commonEnd > 0 &&
    state?.status === "paused" &&
    state.positionMs >= commonEnd
  )
    return "Видео комнаты закончилось. Просмотр приостановлен. Перемотайте назад или начните просмотр заново.";
  if (
    localEnded.value &&
    roomSeconds.value >= durationSeconds.value &&
    props.synchronizationEnabled !== false
  )
    return "Выбранное видео закончилось. Комната продолжает просмотр. Воспроизведение возобновится, когда общая позиция вернётся в пределы вашего файла.";
  return "";
});

const playbackNotice = computed(() => {
  if (endedNotice.value) return endedNotice.value;
  const currentHold = hold.value;
  if (showHoldNotice.value && currentHold?.waitingFor.length) {
    const names = room.value?.peers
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
const localEnded = ref(false);
const roomSeconds = ref(0);
const timelineDuration = computed(() => {
  const ms = roomStore.state.source.source?.durationMs;
  return ms != null && ms > 0 ? ms / 1000 : durationSeconds.value;
});
function updateRoomPosition(): void {
  roomSeconds.value = playback.value
    ? positionAt(playback.value, roomStore.serverNow()) / 1000
    : 0;
}
let timelineTimer: ReturnType<typeof setInterval> | undefined;
const seekPreview = ref<number | null>(null);
const pendingSeek = ref<number | null>(null);
const displayedSeconds = computed(
  () =>
    seekPreview.value ??
    pendingSeek.value ??
    (localEnded.value
      ? Math.min(timelineDuration.value, roomSeconds.value)
      : currentSeconds.value),
);

function updateTimeline(): void {
  const element = video.value;
  if (!element) return;

  durationSeconds.value = Number.isFinite(element.duration)
    ? element.duration
    : 0;
  currentSeconds.value = element.currentTime;
  localEnded.value = element.ended;
  updateRoomPosition();
  if (
    pendingSeek.value !== null &&
    Math.abs(currentSeconds.value - pendingSeek.value) <= 0.05
  ) {
    pendingSeek.value = null;
  }
}

watch(
  () => playback.value?.rev,
  () => {
    updateRoomPosition();
    // A seek beyond a shorter copy can clamp to the same last frame: no seeked
    // event is guaranteed, so release the optimistic slider on the server reply.
    if (
      pendingSeek.value !== null &&
      durationSeconds.value > 0 &&
      roomSeconds.value >= durationSeconds.value
    )
      pendingSeek.value = null;
  },
);

watch(
  seekBlocked,
  (blocked) => {
    if (!blocked) return;
    seekPreview.value = null;
    pendingSeek.value = null;
    seekPointer.value = undefined;
  },
  { flush: "sync" },
);

function finishSeek(): void {
  pendingSeek.value = null;
  updateTimeline();
}

function reportDuration(): void {
  updateTimeline();
  const element = video.value;
  if (!element || !props.src) return;
  const src = element.currentSrc || element.src;
  if (src !== new URL(props.src, document.baseURI).href) return;
  const durationMs =
    Number.isFinite(element.duration) && element.duration > 0
      ? Math.round(element.duration * 1000)
      : null;
  emit("duration-change", src, durationMs);
}

function handleMediaError(): void {
  if (!props.src) return;
  const mediaError = video.value?.error;
  if (!mediaError || mediaError.code === mediaError.MEDIA_ERR_ABORTED) {
    return;
  }

  mediaLoadFailed.value = true;
  const element = video.value;
  if (element) emit("duration-change", element.currentSrc || element.src, null);
  captureException(
    new Error(
      props.isDemo
        ? "Не удалось загрузить демо-видео"
        : "Не удалось открыть выбранное видео",
    ),
  );
}

function previewSeek(event: Event): void {
  if (seekBlocked.value) return;
  seekPreview.value = (event.currentTarget as HTMLInputElement).valueAsNumber;
}

function commitSeek(event: Event): void {
  if (seekBlocked.value) {
    seekPreview.value = null;
    pendingSeek.value = null;
    updateTimeline();
    (event.currentTarget as HTMLInputElement).value = String(
      displayedSeconds.value,
    );
    return;
  }
  const seconds = (event.currentTarget as HTMLInputElement).valueAsNumber;
  pendingSeek.value = seconds;
  seekPreview.value = null;
  roomStore.seek(Math.round(seconds * 1000));
  updateTimeline();
}

const seekPointer = ref<{ id: number; slider: HTMLInputElement }>();

function startSeekPointer(event: PointerEvent): void {
  const slider = event.currentTarget;
  if (
    seekBlocked.value ||
    event.button !== 0 ||
    !(slider instanceof HTMLInputElement)
  )
    return;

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

function handleScreenClick(event: MouseEvent): void {
  if (event.detail > 0) videoScreen.value?.blur();
  showControls(event);
}

function togglePlayback(): void {
  if (controlBlocked.value) return;

  if (isPaused.value) {
    unlockPlayer();
    roomStore.play();
  } else {
    roomStore.pause();
  }
}

function handleSpace(event: KeyboardEvent): void {
  if (event.code === "Escape" && expandedPlayer.value) {
    expandedPlayer.value = false;
    return;
  }

  if (
    props.interactionBlocked ||
    props.synchronizationEnabled === false ||
    !room.value ||
    !props.src ||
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

let bridge: PlayerBridge | undefined;
/** После F5 браузер может не дать включить звук, пока человек не кликнул. */
const playBlocked = ref(false);
const voice = useVoiceStore();

function continueWatching(): void {
  playBlocked.value = false;
  unlockPlayer();
  if (!voice.soundEnabled) void voice.enableSound();
}

function attachPlayer(): void {
  if (video.value && !bridge) {
    bridge = roomStore.attachPlayer(video.value, (blocked) => {
      playBlocked.value = blocked;
    });
    bridge.setEnabled?.(props.synchronizationEnabled !== false);
  }
}

function unlockPlayer(): void {
  attachPlayer();
  void bridge?.unlock();
}

function detachPlayer(): void {
  bridge?.dispose();
  bridge = undefined;
  if (video.value && !video.value.paused) video.value.pause();
}

onMounted(() => {
  attachPlayer();
  timelineTimer = setInterval(updateRoomPosition, 250);
  coarsePointerQuery?.addEventListener("change", updateCoarsePointer);
  document.addEventListener("fullscreenchange", updateFullScreenState);
  window.addEventListener("keydown", handleSpace);
  window.addEventListener("pointerup", releaseSeekFocus);
  window.addEventListener("pointercancel", releaseSeekFocus);
});

onBeforeUnmount(() => {
  clearInterval(timelineTimer);
  coarsePointerQuery?.removeEventListener("change", updateCoarsePointer);
  document.removeEventListener("fullscreenchange", updateFullScreenState);
  window.removeEventListener("keydown", handleSpace);
  window.clearTimeout(controlsTimeout);
  detachPlayer();
  window.removeEventListener("pointerup", releaseSeekFocus);
  window.removeEventListener("pointercancel", releaseSeekFocus);
});

watch(
  () => props.src,
  () => {
    localEnded.value = false;
    durationSeconds.value = 0;
    currentSeconds.value = 0;
    seekPreview.value = null;
    pendingSeek.value = null;
    seekPointer.value = undefined;
    mediaLoadFailed.value = false;
    hideControls();
    if (!props.src) {
      expandedPlayer.value = false;
      if (nativeFullscreen.value) {
        void document.exitFullscreen().catch(captureException);
      }
    }
  },
);

watch(
  () => room.value?.roomId,
  (roomId) => {
    if (roomId) attachPlayer();
    else detachPlayer();
  },
);

watch(
  () => props.synchronizationEnabled,
  (value) => bridge?.setEnabled?.(value !== false),
  { flush: "sync" },
);
defineExpose({ unlockPlayer });
</script>

<template>
  <div
    ref="videoScreen"
    class="room-player"
    :class="{
      'room-player-expanded': expandedPlayer,
      'room-player-paused': isPaused,
      'room-player-controls-visible':
        areControlsVisible ||
        seekPointer !== undefined ||
        (hasCoarsePointer && isPaused),
    }"
    tabindex="0"
    role="group"
    aria-label="Видеоплеер"
    @pointerdown="handlePointerDown"
    @pointermove="handlePointerMove"
    @pointerleave="handlePointerLeave"
    @click="handleScreenClick"
  >
    <video
      ref="video"
      :inert="interactionBlocked || undefined"
      class="room-view-video"
      :src="src"
      preload="auto"
      playsinline
      @loadedmetadata="reportDuration"
      @durationchange="reportDuration"
      @timeupdate="updateTimeline"
      @seeked="finishSeek"
      @ended="finishSeek"
      @dblclick="handleVideoDoubleClick"
      @error="handleMediaError"
      @loadeddata="mediaLoadFailed = false"
    />
    <div
      v-if="room && src"
      class="room-view-player-controls"
      :inert="interactionBlocked || undefined"
    >
      <div class="room-view-player-buttons">
        <button
          type="button"
          class="room-view-player-button room-view-player-skip"
          aria-label="Назад на 15 секунд"
          :disabled="seekBlocked"
          @click="seekBySeconds(-15)"
          @mousedown.prevent
        >
          <img :src="rewindLeftIcon" alt="" />
        </button>

        <button
          type="button"
          class="room-view-player-button"
          :aria-label="isPaused ? 'Играть' : 'Пауза'"
          :disabled="controlBlocked"
          @click="togglePlayback"
          @mousedown.prevent
        >
          <img :src="isPaused ? playIcon : pauseIcon" alt="" />
        </button>

        <button
          type="button"
          class="room-view-player-button room-view-player-skip"
          aria-label="Вперёд на 15 секунд"
          :disabled="seekBlocked"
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
          :max="timelineDuration"
          step="0.1"
          :value="displayedSeconds"
          :disabled="seekBlocked"
          @input="previewSeek"
          @change="commitSeek"
          @pointercancel="seekPreview = null"
          @pointerdown="startSeekPointer"
        />
        <span class="room-view-time">
          {{ formatTime(displayedSeconds) }} /
          {{ formatTime(timelineDuration) }}
        </span>
        <button
          type="button"
          @click="toggleFullScreen"
          class="room-view-fullscreen"
          :aria-label="
            isFullScreen
              ? 'Свернуть полноэкранный режим'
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
    <div class="room-player-notices">
      <slot name="source-notices" />
      <p
        v-if="src && mediaLoadFailed"
        class="room-view-playback-notice"
        role="alert"
      >
        {{
          isDemo
            ? "Не удалось загрузить демо-видео"
            : "Не удалось открыть выбранное видео"
        }}
      </p>
      <p
        v-if="src && playbackNotice"
        class="room-view-playback-notice"
        :class="{ 'room-view-ended-notice': !!endedNotice }"
        role="status"
      >
        {{ playbackNotice }}
        <span v-if="showHoldNotice && hold" aria-hidden="true">
          · до {{ secondsLeft }} с
        </span>
      </p>
      <SyncActions
        v-if="room && src && synchronizationEnabled !== false"
        :room="room"
        :source="roomStore.state.source"
        :playing="playback?.status === 'playing'"
        :health="roomStore.state.health"
        @resync="roomStore.resync()"
        @wait="roomStore.waitForPeers()"
      />
      <p
        v-if="isDemo && src"
        class="room-view-demo-credit"
        aria-label="Демонстрационный ролик"
      >
        Grand Theft Auto VI Launch Trailer ·
        <a href="https://www.rockstargames.com/VI/launch-trailer"
          >Rockstar Games</a
        >
      </p>
    </div>
    <slot name="confirmation" />
    <button
      v-if="
        src &&
        playBlocked &&
        !interactionBlocked &&
        playback?.status === 'playing'
      "
      type="button"
      class="room-view-continue"
      @click="continueWatching"
    >
      Продолжить просмотр
    </button>
  </div>
</template>

<style scoped src="../styles/components/RoomPlayer.css"></style>
