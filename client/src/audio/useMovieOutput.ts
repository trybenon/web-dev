import { watch, type Ref } from "vue";
import { useVoiceStore } from "../livekit/voice";

/** Подключает звук фильма к общему выбору выхода без изменения громкости. */
export function useMovieOutput(video: Readonly<Ref<HTMLVideoElement | null>>) {
  const voice = useVoiceStore();
  watch(
    video,
    (element, _, onCleanup) => {
      if (element) onCleanup(voice.attachMovieOutput(element));
    },
    { immediate: true, flush: "post" },
  );
}
