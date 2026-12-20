import type { PlaybackProbe } from "./probe-playback";
import type { Verdict } from "./verdict";

export function fileCheckMessage(prediction: Verdict, probe: PlaybackProbe) {
  if (prediction.status === "unsupported") {
    return {
      text: "По прогнозу браузер не поддерживает видео в этом файле.",
      canOfferAudioFix: false,
    };
  }

  if (prediction.status === "unknown") {
    return {
      text: "Не удалось проверить совместимость файла.",
      canOfferAudioFix: false,
    };
  }

  if (probe === "audio-detected") {
    return {
      text: "Видео воспроизводится со звуком.",
      canOfferAudioFix: false,
    };
  }

  if (prediction.status === "silent") {
    return prediction.reason === "no-audio"
      ? { text: "В файле нет звуковой дорожки.", canOfferAudioFix: false }
      : {
          text: "Видео может воспроизводиться без звука.",
          canOfferAudioFix: true,
        };
  }

  return probe === "no-audio-signal"
    ? {
        text: "Не удалось подтвердить, что звук воспроизводится.",
        canOfferAudioFix: false,
      }
    : {
        text: "По прогнозу видео должно воспроизводиться со звуком.",
        canOfferAudioFix: false,
      };
}
