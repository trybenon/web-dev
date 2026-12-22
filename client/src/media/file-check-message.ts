import type { PlaybackProbe } from "./probe-playback";
import type { Verdict } from "./verdict";

export function fileCheckMessage(prediction: Verdict, probe: PlaybackProbe) {
  // живая проба важнее прогноза: прогноз не знает, например, контейнер MOV
  if (probe === "audio-detected") {
    return {
      text: "Видео воспроизводится со звуком.",
      canOfferAudioFix: false,
    };
  }

  if (probe === "no-picture") {
    return {
      text: "Браузер не показывает картинку этого видео.",
      canOfferAudioFix: false,
    };
  }

  if (prediction.status === "unsupported") {
    return {
      text: "По прогнозу браузер не поддерживает видео в этом файле.",
      canOfferAudioFix: false,
    };
  }

  if (probe === "playback-failed") {
    return {
      text: "Браузер не смог воспроизвести файл: он повреждён или такой формат не поддерживается.",
      canOfferAudioFix: false,
    };
  }

  if (prediction.status === "unknown") {
    return {
      text: "Не удалось проверить совместимость файла.",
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

  if (probe === "no-audio-signal") {
    return {
      text: "Не удалось подтвердить, что звук воспроизводится.",
      canOfferAudioFix: false,
    };
  }

  if (probe === "inconclusive") {
    return {
      text: "Не удалось проверить воспроизведение. По прогнозу звук должен быть.",
      canOfferAudioFix: false,
    };
  }

  return {
    text: "По прогнозу видео должно воспроизводиться со звуком.",
    canOfferAudioFix: false,
  };
}
