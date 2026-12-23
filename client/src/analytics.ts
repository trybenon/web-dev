export type AnalyticsGoal =
  | "room_created"
  | "room_joined_by_link"
  | "playback_started"
  | "own_file_chosen"
  | "file_mismatch"
  | "mic_enabled"
  | "chat_message_sent"
  | "audio_fix_started";

type MetricaCall =
  | [id: number, method: "init", options: { webvisor: false; defer: true }]
  | [id: number, method: "reachGoal", goal: AnalyticsGoal];

type Metrica = ((...args: MetricaCall) => void) & {
  a?: MetricaCall[];
  l?: number;
};

declare global {
  interface Window {
    ym?: Metrica;
  }
}

function counterId(): number | undefined {
  const value = import.meta.env.VITE_YM_ID?.trim();
  if (!value || !/^\d+$/.test(value)) return;

  const id = Number(value);
  if (Number.isSafeInteger(id) && id > 0) return id;
}

let initialized = false;

type AnalyticsConsent = "accepted" | "rejected";

const consentKey = "watch-together:analytics-consent";
let currentConsent: AnalyticsConsent | undefined;

function getAnalyticsConsent(): AnalyticsConsent | undefined {
  if (currentConsent) return currentConsent;

  try {
    const saved = window.localStorage.getItem(consentKey);
    if (saved === "accepted" || saved === "rejected") return saved;
  } catch {
    // Если браузер запретил хранилище, выбор действует до перезагрузки.
  }
}

export function needsAnalyticsConsent(): boolean {
  return counterId() !== undefined && getAnalyticsConsent() === undefined;
}

export function setAnalyticsConsent(consent: AnalyticsConsent): void {
  currentConsent = consent;

  try {
    window.localStorage.setItem(consentKey, consent);
  } catch {
    // Выбор уже сохранён в памяти текущей страницы.
  }

  if (consent === "accepted") initAnalytics();
}

function containsInvitation(): boolean {
  return (
    new URLSearchParams(window.location.search).has("room") ||
    (document.referrer !== "" &&
      new URL(document.referrer).searchParams.has("room"))
  );
}

export function initAnalytics(): void {
  try {
    const id = counterId();
    if (
      id === undefined ||
      initialized ||
      getAnalyticsConsent() !== "accepted" ||
      containsInvitation()
    )
      return;

    if (!window.ym) {
      // Метрика прочитает очередь, когда её скрипт загрузится.
      const queue: MetricaCall[] = [];
      window.ym = Object.assign((...args: MetricaCall) => queue.push(args), {
        a: queue,
        l: Date.now(),
      });

      const script = document.createElement("script");
      script.async = true;
      script.src = "https://mc.yandex.ru/metrika/tag.js";
      document.head.append(script);
    }

    window.ym(id, "init", { webvisor: false, defer: true });
    initialized = true;
  } catch {
    // Аналитика не должна мешать запуску приложения.
  }
}

export function track(goal: AnalyticsGoal): boolean {
  try {
    const id = counterId();
    if (
      id === undefined ||
      !initialized ||
      getAnalyticsConsent() !== "accepted" ||
      containsInvitation() ||
      !window.ym
    )
      return false;

    window.ym(id, "reachGoal", goal);
    return true;
  } catch {
    // Ошибка сбора метрик не должна мешать действию пользователя.
    return false;
  }
}
