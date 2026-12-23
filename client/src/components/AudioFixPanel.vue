<script setup lang="ts">
/**
 * «Исправить звук» или «Подготовить фильм» поверх плеера: предложение,
 * прогресс с отменой, ошибка.
 * Сам ничего не запускает: только emit, работой управляет RoomView.
 */
import { computed, ref, useId } from "vue";
import { SEEK_BROKEN_TEXT } from "../media/file-check-message";
import type { FixOffer } from "../media/fix-offer";
import type { AudioTrackInfo } from "../media/verdict";
import type { AudioFixState } from "../media/useAudioFix";

const props = defineProps<{
  offer: FixOffer;
  state: AudioFixState;
  /** Сколько места займёт копия фильма; null — чиним без копии. */
  copyBytes: number | null;
}>();
const emit = defineEmits<{
  start: [trackNumber: number];
  cancel: [];
  dismiss: [];
}>();

const selectId = useId();
const tracks = computed(() => props.offer.tracks);
const chosen = ref(props.offer.tracks[0]?.number);

const languages = new Intl.DisplayNames("ru", { type: "language" });
const CODEC_NAMES: Record<string, string> = {
  ac3: "Dolby Digital",
  eac3: "Dolby Digital Plus",
  aac: "AAC",
  flac: "FLAC",
};

function languageName(code: string): string {
  if (!code || code === "und") return "";
  try {
    return languages.of(code) ?? code;
  } catch {
    // в файле бывает что угодно, а DisplayNames бросает на неверный код
    return code;
  }
}

function trackLabel(track: AudioTrackInfo): string {
  const codec = CODEC_NAMES[track.codec ?? ""] ?? track.codec;
  return [languageName(track.language), track.name, codec]
    .filter(Boolean)
    .join(" · ");
}

const problem = computed(() => {
  if (props.offer.seekBroken) return SEEK_BROKEN_TEXT;
  if (props.offer.reason === "container") {
    return "Этот браузер плохо понимает файлы MKV: фильм не откроется или встанет при перемотке.";
  }
  const [first, ...rest] = tracks.value;
  return first && rest.length === 0
    ? `Дорожку «${trackLabel(first)}» этот браузер не играет.`
    : "Эти звуковые дорожки этот браузер не играет.";
});

const price = computed(() => {
  if (props.copyBytes === null) {
    if (props.offer.seekBroken) return "";
    return props.offer.reason === "container"
      ? "Подготовить фильм можно прямо в браузере, он никуда не отправится."
      : "Исправить можно прямо в браузере, файл никуда не отправится.";
  }
  const gigabytes = props.copyBytes / 1e9;
  const size =
    gigabytes >= 1
      ? `${gigabytes.toFixed(1).replace(".", ",")} ГБ`
      : `${Math.max(1, Math.round(props.copyBytes / 1e6))} МБ`;
  return `Копия фильма с исправленным звуком займёт около ${size} и удалится, когда вы выйдете из комнаты. Если браузер попросит разрешения хранить данные, согласитесь.`;
});

const startLabel = computed(() => {
  if (props.state.status === "failed") return "Повторить";
  if (props.copyBytes !== null) return "Сделать копию";
  if (props.offer.seekBroken) return "Всё равно подготовить";
  return props.offer.reason === "container"
    ? "Подготовить фильм"
    : "Исправить звук";
});

const percent = computed(() =>
  props.state.status === "running" ? Math.floor(props.state.progress * 100) : 0,
);

function start(): void {
  if (chosen.value !== undefined) emit("start", chosen.value);
}
</script>

<template>
  <section class="audio-fix" aria-label="Исправление фильма">
    <template v-if="state.status === 'running'">
      <p role="status">
        {{
          offer.reason === "container"
            ? "Готовим фильм. Он откроется сам там, где сейчас комната"
            : "Готовим звук. Фильм можно смотреть и сейчас"
        }}
      </p>
      <div class="audio-fix-row">
        <progress :value="percent" max="100" aria-label="Готово" />
        <span class="audio-fix-percent">{{ percent }} %</span>
        <button type="button" class="audio-fix-button" @click="emit('cancel')">
          Отмена
        </button>
      </div>
    </template>

    <template v-else>
      <p v-if="state.status === 'failed'" role="alert">{{ state.message }}</p>
      <p v-else-if="state.status === 'needs-copy'" role="alert">
        {{ state.message }} {{ price }}
      </p>
      <p v-else>{{ problem }} {{ price }}</p>
      <div v-if="tracks.length > 1" class="audio-fix-row">
        <label :for="selectId">Дорожка</label>
        <select :id="selectId" v-model="chosen" class="audio-fix-select">
          <option
            v-for="track in tracks"
            :key="track.number"
            :value="track.number"
          >
            {{ trackLabel(track) }}
          </option>
        </select>
      </div>
      <div class="audio-fix-row">
        <button type="button" class="audio-fix-button" @click="start">
          {{ startLabel }}
        </button>
        <button type="button" class="audio-fix-button" @click="emit('dismiss')">
          Оставить как есть
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped src="../styles/components/AudioFixPanel.css"></style>
