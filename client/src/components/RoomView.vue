<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";
import { ElMessage } from "element-plus";
import type { RoomView } from "../sync";
import {
  FingerprintSchema,
  type Fingerprint,
  type SourceOffer,
} from "@watch-together/shared";
import generatedDemoFingerprint from "../media/demo-fingerprint.json";
import { compareFingerprints, fingerprintFile } from "../media/fingerprint";
import { useRoomStore } from "../useRoomStore";

import RoomVoiceControls from "./RoomVoiceControls.vue";

import RoomPlayer from "./RoomPlayer.vue";
import RoomVideoSelection from "./RoomVideoSelection.vue";
import RoomSettings from "./RoomSettings.vue";
import RoomPanel from "./RoomPanel.vue";

import settingsIcon from "../assets/room/settingsIcon.svg";
import inviteIcon from "../assets/room/inviteIcon.svg";
import exitIcon from "../assets/room/exitIcon.svg";
import exitIconRed from "../assets/room/exitIconRed.svg";
import changeVideoIcon from "../assets/room/changeFileIcon.svg";

import AudioFixPanel from "./AudioFixPanel.vue";
import { firstFixMethod, fixableTracks } from "../media/audio-fix";
import { useAudioFix } from "../media/useAudioFix";
import type { AudioTrackInfo } from "../media/verdict";
import { checkFile } from "../media/check-file";
import { fileCheckMessage } from "../media/file-check-message";

const props = defineProps<{ room: RoomView | null }>();
const emit = defineEmits<{ leave: [] }>();

const settingsOpen = ref(false);
const mobileQuery = window.matchMedia?.(
  "(max-width: 1024px), (pointer: coarse)",
);
const mobile = ref(mobileQuery?.matches ?? false);

function updateLayout(event: MediaQueryListEvent) {
  mobile.value = event.matches;
}

mobileQuery?.addEventListener("change", updateLayout);

const player = useTemplateRef<InstanceType<typeof RoomPlayer>>("player");
const roomStore = useRoomStore();
const source = computed(() => roomStore.state.source.source);

const demoUrl = "/media/demo.webm";
const demoFingerprint = FingerprintSchema.parse(generatedDemoFingerprint);

type SelectedVideo =
  { kind: "demo" } | { kind: "local"; file: File; url: string };

const selectedVideo = ref<SelectedVideo | null>(null);
const audioCheckMessage = ref<ReturnType<typeof fileCheckMessage> | null>(null);
const isAudioChecking = ref(false);
const audioFix = useAudioFix();
/** Дорожки, которые предлагаем исправить; «Оставить как есть» очищает список. */
const tracksToFix = shallowRef<AudioTrackInfo[]>([]);
/** Склейка не вышла — остаётся копия, но только с согласия. */
const fixMethod = ref(firstFixMethod());

watch(selectedVideo, async (selection, _, onCleanup) => {
  audioCheckMessage.value = null;
  isAudioChecking.value = false;
  tracksToFix.value = [];
  fixMethod.value = firstFixMethod();

  if (selection?.kind !== "local") return;

  let cancelled = false;
  onCleanup(() => {
    cancelled = true;
  });

  isAudioChecking.value = true;

  try {
    const result = await checkFile(selection.file);
    if (!cancelled) {
      audioCheckMessage.value = fileCheckMessage(
        result.prediction,
        result.probe,
      );
      tracksToFix.value = fixableTracks(
        result.info,
        result.prediction,
        result.probe,
      );
    }
  } catch {
    if (!cancelled) {
      audioCheckMessage.value = {
        text: "Не удалось проверить совместимость файла.",
        canOfferAudioFix: false,
      };
    }
  } finally {
    if (!cancelled) {
      isAudioChecking.value = false;
    }
  }
});
// Отпечаток передаётся воркеру, поэтому его поля должны оставаться обычными объектами.
const localFingerprint = shallowRef<Fingerprint | null>(null);
const isFingerprintLoading = ref(false);
const fingerprintError = ref<string | null>(null);
const localDurationMs = ref<number | null>(null);
const metadataReady = ref(false);
const proposalPending = ref(false);
const sourceError = ref<string | null>(null);
const sourcePromptRev = ref<number | null>(null);
const acceptedSourceRev = ref<number | null>(null);
const sharedQuestionRev = ref<number | null>(null);

const videoUrl = computed(() => {
  if (selectedVideo.value?.kind === "demo") return demoUrl;
  // исправленная копия заменяет только адрес: отпечаток и имя — от исходника,
  // поэтому для комнаты файл остаётся тем же
  return audioFix.url.value ?? selectedVideo.value?.url;
});

watch(
  () => audioFix.state.value.status,
  (status) => {
    if (status === "needs-copy") fixMethod.value = "copy";
    if (status !== "done") return;
    tracksToFix.value = [];
    audioCheckMessage.value = null;
    ElMessage.success("Звук исправлен");
  },
);

function startAudioFix(trackNumber: number): void {
  if (selectedVideo.value?.kind !== "local") return;
  void audioFix.start(selectedVideo.value.file, trackNumber, fixMethod.value);
}

function setSelectedVideo(next: SelectedVideo | null): void {
  const previous = selectedVideo.value;
  selectedVideo.value = next;
  audioFix.reset();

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

watch(
  selectedVideo,
  async (selection, _, onCleanup) => {
    const roomId = roomStore.room?.roomId;
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });
    acceptedSourceRev.value = null;
    sharedQuestionRev.value = null;
    localFingerprint.value = null;
    localDurationMs.value = null;
    metadataReady.value = false;
    fingerprintError.value = null;
    sourceError.value = null;
    proposalPending.value = false;
    // Подтверждение относится к источнику комнаты на момент своего выбора.
    sourcePromptRev.value = selection ? (source.value?.rev ?? null) : null;
    isFingerprintLoading.value = !!selection;
    if (!selection) return;

    try {
      const fingerprint =
        selection.kind === "local"
          ? await fingerprintFile(selection.file)
          : demoFingerprint;
      if (
        !cancelled &&
        selectedVideo.value === selection &&
        roomStore.room?.roomId === roomId
      ) {
        localFingerprint.value = fingerprint;
      }
    } catch {
      if (
        !cancelled &&
        selectedVideo.value === selection &&
        roomStore.room?.roomId === roomId
      ) {
        fingerprintError.value =
          "Не удалось проверить файл. Выберите видео заново.";
      }
    } finally {
      if (
        !cancelled &&
        selectedVideo.value === selection &&
        roomStore.room?.roomId === roomId
      ) {
        isFingerprintLoading.value = false;
      }
    }
  },
  { flush: "sync" },
);

function handleDurationChange(src: string, durationMs: number | null): void {
  if (!videoUrl.value || src !== new URL(videoUrl.value, document.baseURI).href)
    return;
  // длительность копии отличается на миллисекунды: оставляем от исходника
  if (audioFix.url.value && metadataReady.value) return;
  localDurationMs.value = durationMs;
  metadataReady.value = true;
}

const localOffer = computed<SourceOffer | null>(() => {
  const selection = selectedVideo.value;
  if (!selection || !localFingerprint.value || !metadataReady.value)
    return null;
  return {
    fingerprint: localFingerprint.value,
    durationMs: localDurationMs.value,
    fileName:
      selection.kind === "demo"
        ? "Демо · Grand Theft Auto VI Launch Trailer"
        : selection.file.name.slice(0, 255) || "Видео",
  };
});

const comparison = computed(() => {
  if (!selectedVideo.value || !localFingerprint.value || !source.value)
    return null;
  return compareFingerprints(
    {
      fingerprint: localFingerprint.value,
      durationMs: localDurationMs.value,
    },
    source.value,
  );
});

const needsConsent = computed(
  () =>
    !!(
      localOffer.value &&
      source.value &&
      comparison.value?.kind !== "match" &&
      acceptedSourceRev.value !== source.value.rev
    ),
);
const showSharedQuestion = computed(
  () => !!(source.value && source.value.rev === sharedQuestionRev.value),
);
const showSourcePrompt = computed(
  () => needsConsent.value || showSharedQuestion.value,
);
const synchronizationEnabled = computed(
  () =>
    !!(
      localOffer.value &&
      source.value &&
      !showSourcePrompt.value &&
      (comparison.value?.kind === "match" ||
        acceptedSourceRev.value === source.value.rev)
    ),
);
const severeMismatch = computed(
  () =>
    comparison.value?.kind === "mismatch" &&
    comparison.value.duration === "different",
);

function acceptMismatch(): void {
  if (!source.value) return;
  acceptedSourceRev.value = source.value.rev;
  if (sourcePromptRev.value === source.value.rev)
    sharedQuestionRev.value = source.value.rev;
  sourcePromptRev.value = null;
  if (!showSharedQuestion.value) player.value?.unlockPlayer();
}
function keepSharedSource(): void {
  sharedQuestionRev.value = null;
  player.value?.unlockPlayer();
}

function proposeLocalSource(): void {
  const offer = localOffer.value;
  if (
    !offer ||
    proposalPending.value ||
    roomStore.connection !== "online" ||
    roomStore.room?.roomId !== props.room?.roomId
  )
    return;
  sourceError.value = null;
  proposalPending.value = true;
  roomStore.proposeSource(offer, source.value?.rev ?? null);
}

watch(
  [
    localOffer,
    () => source.value?.rev,
    () => roomStore.connection,
    () => roomStore.room?.roomId,
  ],
  ([offer]) => {
    if (
      !props.room ||
      roomStore.connection !== "online" ||
      roomStore.room?.roomId !== props.room.roomId
    )
      return;
    const currentSource = source.value;
    if (!offer) {
      if (currentSource) roomStore.reportSourceMatch(currentSource.rev, null);
      return;
    }
    if (!currentSource) {
      if (!proposalPending.value) proposeLocalSource();
      return;
    }
    proposalPending.value = false;
    sourceError.value = null;
    const result = compareFingerprints(offer, currentSource);
    if (result.kind !== "incomparable") {
      roomStore.reportSourceMatch(currentSource.rev, result.kind === "match");
    }
  },
  { flush: "post" },
);

watch(
  () => roomStore.error,
  (error) => {
    if (error && proposalPending.value) {
      proposalPending.value = false;
      sourceError.value =
        "Не удалось сменить общий источник. Попробуйте ещё раз.";
    }
  },
);

watch(
  () => roomStore.connection,
  (connection) => {
    if (connection !== "online") proposalPending.value = false;
  },
);

const sourceNotice = computed(() => {
  if (!selectedVideo.value) return "";
  if (fingerprintError.value) return fingerprintError.value;
  if (isFingerprintLoading.value) return "Проверяем файл…";
  if (!metadataReady.value) return "Получаем длительность видео…";
  if (sourceError.value) return sourceError.value;
  if (roomStore.connection !== "online")
    return "Сверим файл после восстановления связи";
  if (proposalPending.value) return "Устанавливаем источник комнаты…";
  const result = comparison.value;
  if (!result) return "Общий источник комнаты ещё не выбран";
  if (result.kind === "match") return "Файл совпал";
  if (result.kind === "incomparable") return "Не удалось сравнить файлы";
  if (result.duration === "near")
    return "Длительность почти совпадает. Возможно, другая раздача, возможен сдвиг.";
  if (result.duration === "similar")
    return "Длительность не совпадает. Возможно, другая раздача, возможен большой сдвиг, могут быть неудобства с просмотром.";
  if (result.duration === "different")
    return "Длительность сильно не совпадает. Возможно, выбран другой файл, могут быть неудобства с просмотром.";
  return "Не удалось сравнить длительность. Возможны неудобства с синхронным просмотром.";
});

const showMatchNotice = ref(false);

watch(sourceNotice, (notice, _, onCleanup) => {
  showMatchNotice.value = notice === "Файл совпал";
  if (!showMatchNotice.value) return;
  const timer = window.setTimeout(() => {
    showMatchNotice.value = false;
  }, 3000);
  onCleanup(() => window.clearTimeout(timer));
});

const visibleSourceNotice = computed(() =>
  sourceNotice.value === "Файл совпал" && !showMatchNotice.value
    ? ""
    : sourceNotice.value,
);

const collapsibleSourceNotice = computed(
  () =>
    comparison.value?.kind === "mismatch" &&
    metadataReady.value &&
    !isFingerprintLoading.value &&
    !fingerprintError.value &&
    !sourceError.value &&
    roomStore.connection === "online" &&
    !proposalPending.value,
);
const warningElapsed = ref(false);
const warningHovered = ref(false);
const warningFocused = ref(false);
const warningPinned = ref(false);
const warningExpanded = computed(
  () =>
    !warningElapsed.value ||
    warningHovered.value ||
    warningFocused.value ||
    warningPinned.value,
);
watch(
  [sourceNotice, () => source.value?.rev, selectedVideo],
  (_, __, onCleanup) => {
    warningElapsed.value = false;
    warningPinned.value = false;
    if (!collapsibleSourceNotice.value) {
      warningHovered.value = false;
      warningFocused.value = false;
      return;
    }
    const timer = window.setTimeout(() => {
      warningElapsed.value = true;
    }, 3000);
    onCleanup(() => window.clearTimeout(timer));
  },
);

const sourceDescription = computed(() => {
  const current = source.value;
  if (!current) return "";
  // В мобильном плеере название демо уже указано в ссылке на ролик.
  if (
    mobile.value &&
    selectedVideo.value?.kind === "demo" &&
    comparison.value?.kind === "match"
  )
    return "";
  const duration =
    current.durationMs === null
      ? ""
      : ` · ${Math.round(current.durationMs / 1000)} с`;
  return `Смотрим ${current.fileName}${duration}`;
});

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
  mobileQuery?.removeEventListener("change", updateLayout);
  setSelectedVideo(null);
});
</script>

<template>
  <section
    class="room-view"
    :class="{
      'room-view-mobile': mobile,
      'room-view-with-settings': settingsOpen && !mobile,
    }"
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
          :synchronization-enabled="synchronizationEnabled"
          :interaction-blocked="showSourcePrompt"
          @duration-change="handleDurationChange"
        >
          <template #source-notices>
            <div
              v-if="
                videoUrl &&
                (sourceDescription ||
                  visibleSourceNotice ||
                  isAudioChecking ||
                  audioCheckMessage ||
                  tracksToFix.length)
              "
              class="room-view-source"
            >
              <div
                v-if="visibleSourceNotice"
                class="room-view-source-match-status"
                role="status"
              >
                <button
                  v-if="collapsibleSourceNotice"
                  type="button"
                  class="room-view-source-notice"
                  :class="{
                    'room-view-source-warning': severeMismatch,
                    'room-view-source-notice-collapsed': !warningExpanded,
                  }"
                  :aria-label="visibleSourceNotice"
                  :aria-expanded="warningExpanded"
                  @mouseenter="warningHovered = true"
                  @mouseleave="
                    warningHovered = false;
                    warningPinned = false;
                  "
                  @focus="warningFocused = true"
                  @blur="
                    warningFocused = false;
                    warningPinned = false;
                  "
                  @mousedown.prevent
                  @click="warningPinned = !warningPinned"
                >
                  <span v-if="warningExpanded">{{ visibleSourceNotice }}</span>
                  <span v-else aria-hidden="true">!</span>
                </button>
                <p v-else>{{ visibleSourceNotice }}</p>
              </div>
              <p v-if="sourceDescription" class="room-view-source-name">
                {{ sourceDescription }}
              </p>
              <p v-if="isAudioChecking" role="status">Проверяем звук…</p>
              <AudioFixPanel
                v-else-if="
                  tracksToFix.length && selectedVideo?.kind === 'local'
                "
                :tracks="tracksToFix"
                :state="audioFix.state.value"
                :copy-bytes="
                  fixMethod === 'copy' ? selectedVideo.file.size : null
                "
                @start="startAudioFix"
                @cancel="audioFix.cancel()"
                @dismiss="tracksToFix = []"
              />
              <p v-else-if="audioCheckMessage" role="status">
                {{ audioCheckMessage.text }}
              </p>
            </div>
          </template>
          <template #confirmation>
            <div v-if="showSourcePrompt" class="room-view-source-overlay">
              <div
                class="room-view-source-confirmation"
                role="group"
                :aria-label="
                  needsConsent
                    ? 'Продолжить синхронный просмотр с этим файлом?'
                    : 'Сделать общим для комнаты?'
                "
              >
                <template v-if="needsConsent">
                  <p :class="{ 'room-view-source-warning': severeMismatch }">
                    {{ sourceNotice }}
                  </p>
                  <p>Продолжить синхронный просмотр с этим файлом?</p>
                  <div class="room-view-source-confirmation-actions">
                    <el-button native-type="button" @click="acceptMismatch"
                      >Да</el-button
                    >
                    <el-button
                      native-type="button"
                      @click="setSelectedVideo(null)"
                      >Выбрать другой файл</el-button
                    >
                  </div>
                </template>
                <template v-else>
                  <p>Сделать общим для комнаты?</p>
                  <p v-if="sourceError" role="alert">{{ sourceError }}</p>
                  <div class="room-view-source-confirmation-actions">
                    <el-button
                      native-type="button"
                      :disabled="
                        roomStore.connection !== 'online' || proposalPending
                      "
                      @click="proposeLocalSource"
                      >Да</el-button
                    >
                    <el-button
                      native-type="button"
                      :disabled="proposalPending"
                      @click="keepSharedSource"
                      >Нет</el-button
                    >
                  </div>
                </template>
              </div>
            </div>
          </template>
        </RoomPlayer>

        <div
          v-if="room && !videoUrl && sourceDescription"
          class="room-view-source"
        >
          <p class="room-view-source-name">{{ sourceDescription }}</p>
        </div>
      </div>

      <div class="room-view-toolbar">
        <el-button
          v-if="!source && localOffer && sourceError"
          native-type="button"
          :disabled="roomStore.connection !== 'online' || proposalPending"
          @click="proposeLocalSource"
          >Повторить</el-button
        >
        <div class="room-view-toolbar-left">
          <el-tooltip
            :disabled="mobile"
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
            :disabled="mobile"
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
        <div class="room-view-toolbar-centre">
          <RoomVoiceControls v-if="room" />
        </div>
        <div class="room-view-toolbar-right">
          <el-tooltip
            :disabled="mobile"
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
            :disabled="mobile"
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

    <RoomPanel
      v-if="room"
      v-model="settingsOpen"
      :mobile="mobile"
      title="Настройки комнаты"
    >
      <RoomSettings
        :room="room"
        :source="roomStore.state.source"
        @close="settingsOpen = false"
        :volume="videoVolume"
        @volume-change="setVideoVolume"
        @toggle-volume="toggleVideoVolume"
        @volume-commit="rememberVideoVolume"
      />
    </RoomPanel>
  </section>
</template>

<style scoped src="../styles/components/RoomView.css"></style>
