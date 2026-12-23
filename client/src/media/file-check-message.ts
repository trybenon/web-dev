import type { PlaybackProbe } from "./probe-playback";
import type { Verdict } from "./verdict";

export const SEEK_BROKEN_TEXT =
  "Firefox на Mac зависает, если перемотать это видео: ошибка в самом браузере. Лучше откройте комнату в Chrome или Safari.";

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
      text: "Браузер не показывает картинку этого видео. Попробуйте запустить в другом браузере.",
      canOfferAudioFix: false,
    };
  }

  if (prediction.status === "unsupported") {
    return {
      text: "Этот браузер не поддерживает видео из файла. Попробуйте запустить в другом браузере.",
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
          text: "Этот браузер не играет звук из файла.",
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
