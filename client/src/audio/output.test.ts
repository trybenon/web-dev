// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAudioOutput } from "./output";
import { createVoiceMixer } from "./mixer";

const originalSetSinkId = Object.getOwnPropertyDescriptor(
  HTMLMediaElement.prototype,
  "setSinkId",
);

function device(deviceId: string): MediaDeviceInfo {
  return {
    kind: "audiooutput",
    deviceId,
    groupId: "",
    label: deviceId,
    toJSON: () => ({}),
  };
}

class FakeContext extends EventTarget {
  sinkId = "";
  setSinkId = vi.fn(async (id: string) => {
    this.sinkId = id;
    this.dispatchEvent(new Event("sinkchange"));
  });
}

class FakeMovie extends EventTarget {
  sinkId = "";
  volume = 0.4;
  setSinkId = vi.fn(async (id: string) => {
    this.sinkId = id;
  });
}

const asMovie = (movie: FakeMovie) => movie as unknown as HTMLMediaElement;

let mediaDevices: EventTarget & { enumerateDevices: ReturnType<typeof vi.fn> };
const asContext = (context: EventTarget) => context as unknown as AudioContext;

beforeEach(() => {
  mediaDevices = Object.assign(new EventTarget(), {
    enumerateDevices: vi
      .fn()
      .mockResolvedValue([device("default"), device("headphones")]),
  });
  vi.stubGlobal("navigator", { mediaDevices });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalSetSinkId)
    Object.defineProperty(
      HTMLMediaElement.prototype,
      "setSinkId",
      originalSetSinkId,
    );
  else Reflect.deleteProperty(HTMLMediaElement.prototype, "setSinkId");
});

function mediaElementRoute() {
  const setSinkId = vi.fn(async function (this: HTMLMediaElement, id: string) {
    Object.defineProperty(this, "sinkId", { configurable: true, value: id });
    this.dispatchEvent(new Event("sinkchange"));
  });
  Object.defineProperty(HTMLMediaElement.prototype, "setSinkId", {
    configurable: true,
    value: setSinkId,
  });
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const track = { stop: vi.fn() };
  const streamOutput = {
    stream: { getTracks: () => [track] },
    disconnect: vi.fn(),
  };
  const connect = vi.fn();
  const context = Object.assign(new EventTarget(), {
    destination: {},
    createMediaStreamDestination: () => streamOutput,
    createGain: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
    // к выходу подключён ограничитель, а не сам микшер
    createDynamicsCompressor: () => ({
      threshold: {},
      knee: {},
      ratio: {},
      attack: {},
      release: {},
      connect,
      disconnect: vi.fn(),
    }),
  });
  return {
    context: asContext(context),
    streamOutput,
    connect,
    setSinkId,
    play,
    track,
  };
}

describe("общий звуковой выход", () => {
  it("переключает фильм без подключения голосового чата", async () => {
    const output = useAudioOutput();
    const movie = new FakeMovie();
    const detachMovie = output.attachMediaElement(asMovie(movie));
    await vi.waitFor(() => expect(output.pending.value).toBe(false));
    await output.selectDevice("headphones");
    expect(movie.sinkId).toBe("headphones");
    expect(movie.volume).toBe(0.4);
    expect(output.selectedId.value).toBe("headphones");
    detachMovie();
  });

  it("общий выбор переключает фильм и голоса, сохраняя громкость фильма", async () => {
    const output = useAudioOutput();
    const context = new FakeContext();
    const movie = new FakeMovie();
    const detach = output.attach(asContext(context));
    const detachMovie = output.attachMediaElement(asMovie(movie));
    await vi.waitFor(() => expect(output.pending.value).toBe(false));
    await output.selectDevice("headphones");
    expect(context.sinkId).toBe("headphones");
    expect(movie.sinkId).toBe("headphones");
    expect(movie.volume).toBe(0.4);
    detach();
    // Потеря голосовой связи не забирает управление звуком фильма.
    await output.selectDevice("");
    expect(movie.sinkId).toBe("");
    detachMovie();
  });

  it("возвращает оба потока на прежний выход при ошибке переключения фильма", async () => {
    const output = useAudioOutput();
    const context = new FakeContext();
    const movie = new FakeMovie();
    const detach = output.attach(asContext(context));
    const detachMovie = output.attachMediaElement(asMovie(movie));
    await vi.waitFor(() => expect(output.pending.value).toBe(false));
    movie.setSinkId.mockRejectedValueOnce(
      new DOMException("Denied", "NotAllowedError"),
    );
    await output.selectDevice("headphones");
    expect(context.sinkId).toBe("");
    expect(movie.sinkId).toBe("");
    expect(output.selectedId.value).toBe("");
    expect(output.error.value).toContain("не разрешил");
    detachMovie();
    detach();
  });

  it("при HTML audio-маршруте тоже переключает фильм вместе с голосами", async () => {
    const route = mediaElementRoute();
    const output = useAudioOutput();
    const movie = new FakeMovie();
    const detach = output.attach(route.context);
    const detachMovie = output.attachMediaElement(asMovie(movie));
    await vi.waitFor(() => expect(output.pending.value).toBe(false));
    await output.selectDevice("headphones");
    expect(route.setSinkId).toHaveBeenCalledWith("headphones");
    expect(movie.sinkId).toBe("headphones");
    detachMovie();
    detach();
  });

  it("без AudioContext.setSinkId выводит микшер через один audio-элемент", async () => {
    const route = mediaElementRoute();
    const output = useAudioOutput();
    const detach = output.attach(route.context);
    const mixer = createVoiceMixer(route.context, output.destination!);
    expect(output.supported.value).toBe(true);
    expect(route.connect).toHaveBeenCalledExactlyOnceWith(route.streamOutput);
    expect(route.connect).not.toHaveBeenCalledWith(route.context.destination);
    const element = document.querySelector("audio");
    expect(element?.muted).toBe(false);
    await output.selectDevice("headphones");
    expect(route.setSinkId).toHaveBeenCalledWith("headphones");
    expect(output.selectedId.value).toBe("headphones");
    detach();
    mixer.dispose();
    expect(document.querySelector("audio")).toBeNull();
    expect(route.track.stop).toHaveBeenCalledOnce();
  });

  it("после блокировки autoplay позволяет запустить audio-выход нажатием", async () => {
    const route = mediaElementRoute();
    route.play.mockRejectedValueOnce(
      new DOMException("Autoplay", "NotAllowedError"),
    );
    const output = useAudioOutput();
    const detach = output.attach(route.context);
    await output.refresh();
    expect(output.playbackReady.value).toBe(false);
    await output.resume();
    expect(output.playbackReady.value).toBe(true);
    detach();
  });

  it("переключает именно аудиоконтекст и возвращает системный выход", async () => {
    const output = useAudioOutput();
    const context = new FakeContext();
    const detach = output.attach(asContext(context));
    await output.refresh();
    expect(output.supported.value).toBe(true);
    expect(output.devices.value.map((item) => item.deviceId)).toEqual([
      "headphones",
    ]);
    await output.selectDevice("headphones");
    expect(context.setSinkId).toHaveBeenCalledWith("headphones");
    expect(output.selectedId.value).toBe("headphones");
    await output.selectDevice("");
    expect(output.selectedId.value).toBe("");
    detach();
  });

  it("сохраняет предыдущий выход при отказе браузера", async () => {
    const output = useAudioOutput();
    const context = new FakeContext();
    const detach = output.attach(asContext(context));
    context.setSinkId.mockRejectedValueOnce(
      new DOMException("Denied", "NotAllowedError"),
    );
    await output.selectDevice("headphones");
    expect(output.selectedId.value).toBe("");
    expect(output.error.value).toContain("не разрешил");
    expect(output.pending.value).toBe(false);
    detach();
  });

  it("возвращается на системный выход, когда наушники исчезают", async () => {
    const output = useAudioOutput();
    const context = new FakeContext();
    const detach = output.attach(asContext(context));
    await output.selectDevice("headphones");
    mediaDevices.enumerateDevices.mockResolvedValue([device("default")]);
    await output.refresh();
    expect(context.setSinkId).toHaveBeenLastCalledWith("");
    expect(output.selectedId.value).toBe("");
    detach();
  });

  it("обнаруживает отсутствие поддержки без захвата микрофона", () => {
    const output = useAudioOutput();
    const detach = output.attach(asContext(new EventTarget()));
    expect(output.supported.value).toBe(false);
    expect(mediaDevices.enumerateDevices).not.toHaveBeenCalled();
    detach();
  });

  it("после выхода снимает подписки и игнорирует старый запрос", async () => {
    const output = useAudioOutput();
    const context = new FakeContext();
    const detach = output.attach(asContext(context));
    await output.refresh();
    let finish!: () => void;
    context.setSinkId.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const selection = output.selectDevice("headphones");
    detach();
    finish();
    await selection;
    expect(output.selectedId.value).toBe("");
    expect(output.pending.value).toBe(false);
    const calls = mediaDevices.enumerateDevices.mock.calls.length;
    mediaDevices.dispatchEvent(new Event("devicechange"));
    expect(mediaDevices.enumerateDevices).toHaveBeenCalledTimes(calls);
  });
});
