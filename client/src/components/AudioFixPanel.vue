<script setup lang="ts">
/**
 * «Исправить звук» поверх плеера: предложение, прогресс с отменой, ошибка.
 * Сам ничего не запускает: только emit, работой управляет RoomView.
 */
import { computed, ref, useId } from "vue";
import type { AudioTrackInfo } from "../media/verdict";
import type { AudioFixState } from "../media/useAudioFix";

const props = defineProps<{
  /** Дорожки, которые можно исправить. Не пустой список. */
  tracks: AudioTrackInfo[];
  state: AudioFixState;
  /** Размер фильма: копия займёт примерно столько же. */
  sizeBytes: number;
}>();
const emit = defineEmits<{
  start: [trackNumber: number];
  cancel: [];
  dismiss: [];
}>();

const selectId = useId();
const chosen = ref(props.tracks[0]?.number);

const languages = new Intl.DisplayNames("ru", { type: "language" });
const CODEC_NAMES: Record<string, string> = {
  ac3: "Dolby Digital",
  eac3: "Dolby Digital Plus",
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
  const [first, ...rest] = props.tracks;
  return first && rest.length === 0
    ? `Дорожку «${trackLabel(first)}» этот браузер не играет.`
    : "Эти звуковые дорожки этот браузер не играет.";
});

const size = computed(() => {
  const gigabytes = props.sizeBytes / 1e9;
  return gigabytes >= 1
    ? `${gigabytes.toFixed(1).replace(".", ",")} ГБ`
    : `${Math.max(1, Math.round(props.sizeBytes / 1e6))} МБ`;
});

const percent = computed(() =>
  props.state.status === "running" ? Math.floor(props.state.progress * 100) : 0,
);

function start(): void {
  if (chosen.value !== undefined) emit("start", chosen.value);
}
</script>

<template>
  <section class="audio-fix" aria-label="Исправление звука">
    <template v-if="state.status === 'running'">
      <p role="status">Готовим звук. Фильм можно смотреть и сейчас</p>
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
      <p v-else>
        {{ problem }} Копия фильма с исправленным звуком займёт около
        {{ size }} и удалится, когда вы выйдете из комнаты. Если браузер
        попросит разрешения хранить данные, согласитесь.
      </p>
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
          {{ state.status === "failed" ? "Повторить" : "Исправить звук" }}
        </button>
        <button type="button" class="audio-fix-button" @click="emit('dismiss')">
          Оставить как есть
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped src="../styles/components/AudioFixPanel.css"></style>
