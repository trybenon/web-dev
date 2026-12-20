<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import { ElMessage } from "element-plus";
import type { RoomView } from "../sync";
import type { Fingerprint } from "@watch-together/shared";

import RoomPlayer from "./RoomPlayer.vue";
import RoomVideoSelection from "./RoomVideoSelection.vue";
import RoomSettings from "./RoomSettings.vue";

import settingsIcon from "../assets/room/settingsIcon.svg";
import inviteIcon from "../assets/room/inviteIcon.svg";
import exitIcon from "../assets/room/exitIcon.svg";
import exitIconRed from "../assets/room/exitIconRed.svg";
import changeVideoIcon from "../assets/room/changeFileIcon.svg";

const props = defineProps<{ room: RoomView | null }>();
const emit = defineEmits<{ leave: [] }>();

const settingsOpen = ref(false);
const player = useTemplateRef<InstanceType<typeof RoomPlayer>>("player");

const demoUrl = "/media/demo.webm";

type SelectedVideo =
  { kind: "demo" } | { kind: "local"; file: File; url: string };

const selectedVideo = ref<SelectedVideo | null>(null);
const localFingerprint = ref<Fingerprint | null>(null);
const isFingerprintLoading = ref(false);
const fingerprintError = ref<string | null>(null);
const localDurationMs = ref<number | null>(null);

const videoUrl = computed(() => {
  if (selectedVideo.value?.kind === "demo") return demoUrl;
  return selectedVideo.value?.url;
});

function setSelectedVideo(next: SelectedVideo | null): void {
  const previous = selectedVideo.value;
  selectedVideo.value = next;
  localFingerprint.value = null;
  isFingerprintLoading.value = false;
  fingerprintError.value = null;
  localDurationMs.value = null;

  if (previous?.kind === "local") {
    URL.revokeObjectURL(previous.url);
  }
}

function selectFile(file: File): void {
  const url = URL.createObjectURL(file);
  setSelectedVideo({ kind: "local", file, url });
}

function selectDemo(): void {
  setSelectedVideo({ kind: "demo" });
}

const videoVolume = ref(100);
let lastAudibleVolume = 100;

function setVideoVolume(value: number): void {
  videoVolume.value = value;
}

function rememberVideoVolume(value: number): void {
  if (value > 0) lastAudibleVolume = value;
}

function toggleVideoVolume(): void {
  if (videoVolume.value === 0) {
    setVideoVolume(lastAudibleVolume);
  } else {
    rememberVideoVolume(videoVolume.value);
    setVideoVolume(0);
  }
}

function unlockPlayer(): void {
  player.value?.unlockPlayer();
}

defineExpose({ unlockPlayer });

async function copyInvite(): Promise<void> {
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

watch(
  () => props.room?.roomId,
  (roomId, previousRoomId) => {
    if (roomId !== previousRoomId) {
      settingsOpen.value = false;
      setSelectedVideo(null);
    }
  },
);

onBeforeUnmount(() => {
  setSelectedVideo(null);
});
</script>

<template>
  <section
    class="room-view"
    :class="{ 'room-view-with-settings': settingsOpen }"
  >
    <div class="room-view-main">
      <div
        class="room-view-screen"
        :class="{ 'room-view-screen-empty': !videoUrl }"
      >
        <RoomVideoSelection
          v-if="room && !videoUrl"
          @select-file="selectFile"
          @select-demo="selectDemo"
        />

        <RoomPlayer
          v-show="room && !!videoUrl"
          ref="player"
          :src="videoUrl"
          :is-demo="selectedVideo?.kind === 'demo'"
          :volume="videoVolume"
        />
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
        <div class="room-view-toolbar-right">
          <el-tooltip
            v-if="selectedVideo"
            content="Сменить видео"
            placement="top"
            :show-arrow="false"
            popper-class="room-toolbar-tooltip"
          >
            <el-button
              class="room-view-action"
              native-type="button"
              aria-label="Сменить видео"
              @click="setSelectedVideo(null)"
            >
              <img :src="changeVideoIcon" alt="" />
            </el-button>
          </el-tooltip>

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
