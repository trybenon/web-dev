import { ref } from "vue";
import { isWebKitOnly } from "../sync/controller";

// AudioContext.setSinkId пока отсутствует в стандартных DOM-типах TypeScript.
type OutputContext = AudioContext & {
  setSinkId?: (deviceId: string) => Promise<void>;
  readonly sinkId?: string | object;
};

export function useAudioOutput() {
  const devices = ref<MediaDeviceInfo[]>([]);
  const selectedId = ref("");
  const supported = ref(false);
  const pending = ref(false);
  const error = ref<string | null>(null);
  const playbackReady = ref(true);
  let context: OutputContext | null = null;
  let sink: Pick<OutputContext, "sinkId" | "setSinkId"> | null = null;
  let destination: AudioNode | null = null;
  let outputElement: HTMLAudioElement | null = null;
  let movieElement: HTMLMediaElement | null = null;
  let revision = 0;

  function activeRoute() {
    return context ?? movieElement;
  }

  function updateDevices(): void {
    void refresh();
  }

  function syncSelection(): void {
    const id = sink?.sinkId;
    selectedId.value = typeof id === "string" && id !== "default" ? id : "";
  }

  async function refresh(): Promise<void> {
    const current = activeRoute();
    if (!current || !supported.value) return;
    const request = ++revision;
    try {
      const available = await navigator.mediaDevices.enumerateDevices();
      if (activeRoute() !== current || request !== revision) return;
      devices.value = available.filter(
        (device) =>
          device.kind === "audiooutput" &&
          device.deviceId &&
          device.deviceId !== "default" &&
          device.deviceId !== "communications",
      );
      syncSelection();
      if (
        selectedId.value &&
        !devices.value.some((device) => device.deviceId === selectedId.value)
      ) {
        await selectDevice("");
      }
    } catch {
      if (activeRoute() === current && request === revision) {
        error.value = "Не удалось получить список устройств воспроизведения.";
      }
    }
  }

  async function selectDevice(deviceId: string): Promise<void> {
    const current = activeRoute();
    const target = sink;
    if (!current || !target?.setSinkId || pending.value) return;
    pending.value = true;
    error.value = null;
    const previousId = selectedId.value;
    let switched = false;
    try {
      await target.setSinkId(deviceId);
      if (activeRoute() !== current) return;
      if (movieElement && movieElement !== target) {
        if (typeof movieElement.setSinkId !== "function" && deviceId) {
          throw new Error("Media element output selection is unavailable");
        }
        await movieElement.setSinkId?.(deviceId);
      }
      switched = true;
      if (activeRoute() === current) syncSelection();
    } catch (cause) {
      if (activeRoute() !== current) return;
      error.value =
        (cause instanceof DOMException || cause instanceof Error) &&
        cause.name === "NotAllowedError"
          ? "Браузер не разрешил использовать выбранное устройство."
          : "Не удалось переключить звук. Проверьте подключение устройства.";
      // Если фильм не переключился, возвращаем голос на прежний выход.
      try {
        await target.setSinkId(previousId);
        if (activeRoute() === current)
          await movieElement?.setSinkId?.(previousId);
      } catch {
        if (activeRoute() === current) {
          error.value =
            "Не удалось восстановить общий выход. Выберите устройство ещё раз.";
        }
      }
      if (activeRoute() !== current) return;
      syncSelection();
    } finally {
      if (activeRoute() === current) {
        pending.value = false;
        // Устройство могло исчезнуть, пока браузер переключал выход.
        if (switched) void refresh();
      }
    }
  }

  function attachMediaElement(element: HTMLMediaElement): () => void {
    movieElement = element;
    if (!context) {
      sink = element;
      supported.value = typeof element.setSinkId === "function";
    }
    navigator.mediaDevices?.addEventListener("devicechange", updateDevices);
    void refresh();
    // В том числе применяем выбор, сделанный до появления плеера.
    if (!pending.value) void selectDevice(selectedId.value);
    return () => {
      if (movieElement !== element) return;
      movieElement = null;
      if (!context) {
        revision += 1;
        sink = null;
        supported.value = false;
        devices.value = [];
        selectedId.value = "";
        pending.value = false;
        navigator.mediaDevices?.removeEventListener(
          "devicechange",
          updateDevices,
        );
      }
    };
  }

  async function resume(): Promise<void> {
    const element = outputElement;
    if (!element) return;
    await element.play();
    if (outputElement === element) playbackReady.value = true;
  }

  function recoverMovieAudioAfterMicStart(): void {
    const movie = movieElement;
    const { userAgent, maxTouchPoints } = navigator;
    if (
      !movie ||
      !userAgent.includes("Macintosh") ||
      !isWebKitOnly(userAgent) ||
      maxTouchPoints > 1 ||
      movie.paused ||
      movie.ended ||
      movie.seeking ||
      movie.muted ||
      movie.volume === 0
    )
      return;

    // В Safari первая активация микрофона может оставить играющее видео
    // без звука. Короткая локальная перемотка переинициализирует вывод.
    const position = movie.currentTime;
    const ranges = movie.seekable;
    for (let i = 0; i < ranges.length; i++) {
      const start = ranges.start(i);
      const end = ranges.end(i);
      if (position < start || position >= end) continue;
      const offset = 0.1;
      const target =
        position - start >= offset ? position - offset : position + offset;
      if (target < end) movie.currentTime = target;
      return;
    }
  }

  function attach(next: AudioContext): () => void {
    const preferredId = selectedId.value;
    context = next;
    destination = next.destination;
    sink = context;
    playbackReady.value = true;
    let streamOutput: MediaStreamAudioDestinationNode | null = null;
    let element: HTMLAudioElement | null = null;

    // Safari macOS умеет выбирать выход у <audio>, но не у AudioContext.
    if (
      typeof context.setSinkId !== "function" &&
      typeof HTMLMediaElement.prototype.setSinkId === "function"
    ) {
      streamOutput = next.createMediaStreamDestination();
      destination = streamOutput;
      element = document.createElement("audio");
      element.srcObject = streamOutput.stream;
      element.autoplay = true;
      element.hidden = true;
      element.setAttribute("playsinline", "");
      document.body.append(element);
      outputElement = element;
      sink = element;
      playbackReady.value = false;
    }

    supported.value = typeof sink.setSinkId === "function";
    pending.value = false;
    error.value = null;
    syncSelection();
    const playing = () => {
      playbackReady.value = true;
    };
    const paused = () => {
      playbackReady.value = false;
    };
    element?.addEventListener("playing", playing);
    element?.addEventListener("pause", paused);
    navigator.mediaDevices?.addEventListener("devicechange", updateDevices);
    const sinkEvents = element ?? next;
    sinkEvents.addEventListener("sinkchange", syncSelection);
    // При блокировке autoplay кнопку «Включить звук» оставляем видимой.
    void resume().catch(() => {});
    void refresh();
    if (movieElement || preferredId) void selectDevice(preferredId);

    return () => {
      if (!movieElement)
        navigator.mediaDevices?.removeEventListener(
          "devicechange",
          updateDevices,
        );
      sinkEvents.removeEventListener("sinkchange", syncSelection);
      element?.removeEventListener("playing", playing);
      element?.removeEventListener("pause", paused);
      if (element) {
        element.pause();
        element.srcObject = null;
        element.remove();
      }
      streamOutput?.stream.getTracks().forEach((track) => track.stop());
      streamOutput?.disconnect();
      if (context !== next) return;
      revision += 1;
      context = null;
      sink = movieElement;
      destination = null;
      outputElement = null;
      if (!movieElement) devices.value = [];
      supported.value = typeof sink?.setSinkId === "function";
      syncSelection();
      pending.value = false;
      error.value = null;
      playbackReady.value = true;
    };
  }

  return {
    devices,
    selectedId,
    supported,
    pending,
    error,
    playbackReady,
    get destination() {
      return destination;
    },
    attach,
    attachMediaElement,
    resume,
    refresh,
    recoverMovieAudioAfterMicStart,
    selectDevice,
  };
}
