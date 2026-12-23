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
  | [id: number, method: "init", options: { webvisor: false }]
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

export function initAnalytics(): void {
  try {
    const id = counterId();
    if (id === undefined || initialized) return;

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

    window.ym(id, "init", { webvisor: false });
    initialized = true;
  } catch {
    // Аналитика не должна мешать запуску приложения.
  }
}

export function track(goal: AnalyticsGoal): void {
  try {
    const id = counterId();
    if (id === undefined) return;

    window.ym?.(id, "reachGoal", goal);
  } catch {
    // Ошибка сбора метрик не должна мешать действию пользователя.
  }
}
