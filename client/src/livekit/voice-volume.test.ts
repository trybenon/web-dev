// @vitest-environment jsdom
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { useVoiceStore } from "./voice";
import { useParticipantVolume } from "./participant-volume";
import { useMediaConnection } from "./connection";
import { useRoomStore } from "../useRoomStore";

vi.mock("./connection", async () => {
  const { defineStore } = await import("pinia");
  const { shallowRef } = await import("vue");
  return {
    useMediaConnection: defineStore("media", () => ({
      room: shallowRef<unknown>(null),
      status: shallowRef("ready"),
      preferredMicrophoneId: shallowRef(""),
    })),
  };
});
vi.mock("../useRoomStore", async () => {
  const { defineStore } = await import("pinia");
  const { shallowRef } = await import("vue");
  return {
    useRoomStore: defineStore("room", () => ({
      room: shallowRef({
        roomId: "room",
        you: "you",
        peers: ["you", "anna", "boris"].map((peerId) => ({ peerId })),
      }),
      connection: shallowRef("online"),
    })),
  };
});

class AudioNodeMock {
  connect = vi.fn();
  disconnect = vi.fn();
  gain = {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn((value: number) => {
      this.gain.value = value;
    }),
    setTargetAtTime: vi.fn((value: number) => {
      this.gain.value = value;
    }),
  };
}
class Context extends EventTarget {
  static created: Context[] = [];
  destination = new AudioNodeMock();
  gains: AudioNodeMock[] = [];
  currentTime = 0;
  state = "running";
  constructor() {
    super();
    Context.created.push(this);
  }
  createGain() {
    const gain = new AudioNodeMock();
    this.gains.push(gain);
    return gain;
  }
  createDynamicsCompressor() {
    const param = () => ({ value: 0 });
    return Object.assign(new AudioNodeMock(), {
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
    });
  }
  createMediaStreamSource() {
    return new AudioNodeMock();
  }
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
}
class Events {
  handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  on(event: string, handler: (...args: unknown[]) => void) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(handler);
  }
  off(event: string, handler: (...args: unknown[]) => void) {
    this.handlers.get(event)?.delete(handler);
  }
  emit(event: string, ...args: unknown[]) {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }
}
const track = (id: string) => ({
  mediaStreamTrack: { id, kind: "audio" } as MediaStreamTrack,
});
class Peer extends Events {
  identity: string;
  isMicrophoneEnabled = false;
  setMicrophoneEnabled = vi.fn<
    (enabled: boolean, options?: unknown) => Promise<void>
  >(async (enabled) => {
    this.isMicrophoneEnabled = enabled;
  });
  audioTrackPublications = new Map<
    string,
    { track: ReturnType<typeof track> }
  >();
  constructor(identity: string) {
    super();
    this.identity = identity;
  }
}
class Room extends Events {
  localParticipant = new Peer("you");
  remoteParticipants = new Map(
    ["anna", "boris"].map((id) => {
      const peer = new Peer(id);
      peer.audioTrackPublications.set(id, { track: track(id) });
      return [id, peer];
    }),
  );
}

let pinia: ReturnType<typeof createPinia>;
let media: { room: Room | null; status: string; preferredMicrophoneId: string };
beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  useRoomStore();
  media = useMediaConnection() as unknown as typeof media;
  Context.created = [];
  vi.stubGlobal("AudioContext", Context);
  vi.stubGlobal("MediaStream", class {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => {
  disposePinia(pinia);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("связь регулятора участника с живым микшером", () => {
  it("сразу применяет mute только к выбранному голосу и возвращает прежний уровень", () => {
    media.room = new Room();
    const voice = useVoiceStore();
    const volume = useParticipantVolume();
    const [master, anna, boris] = Context.created[0].gains;
    volume.setVolume("anna", 40);
    expect(anna.gain.value).toBe(0.4);
    volume.toggleVolume("anna");
    expect(anna.gain.value).toBe(0);
    expect(anna.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
    expect(boris.gain.value).toBe(1);
    expect(master.gain.value).toBe(1);
    volume.toggleVolume("anna");
    expect(anna.gain.value).toBe(0.4);
    voice.voicesVolume = 30;
    expect(master.gain.value).toBe(0.3);
    expect(anna.gain.value).toBe(0.4);
  });

  it("применяет mute, установленный до подключения треков", () => {
    useVoiceStore();
    const volume = useParticipantVolume();
    volume.setVolume("anna", 0);
    media.room = new Room();
    expect(Context.created[0].gains[1].gain.value).toBe(0);
    expect(Context.created[0].gains[2].gain.value).toBe(1);
  });

  it("не теряет mute при новой подписке и убирает обработчики при выходе", () => {
    const room = new Room();
    media.room = room;
    useVoiceStore();
    useParticipantVolume().setVolume("anna", 0);
    const peer = room.remoteParticipants.get("anna")!;
    room.emit(
      "trackUnsubscribed",
      peer.audioTrackPublications.get("anna")!.track,
    );
    room.emit("trackSubscribed", track("anna-new"), {}, peer);
    expect(Context.created[0].gains.at(-1)!.gain.value).toBe(0);
    media.room = null;
    expect(room.handlers.get("trackSubscribed")?.size).toBe(0);
    expect(Context.created[0].close).toHaveBeenCalledOnce();
    expect(document.querySelectorAll("audio")).toHaveLength(0);
  });
});

describe("микрофон и ошибки доступа", () => {
  it("при входе выключен и публикуется только по нажатию", async () => {
    const room = new Room();
    media.room = room;
    const voice = useVoiceStore();
    expect(voice.microphoneEnabled).toBe(false);
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
    await voice.setMicrophoneEnabled(true);
    expect(voice.microphoneEnabled).toBe(true);
    await voice.setMicrophoneEnabled(false);
    expect(voice.microphoneEnabled).toBe(false);
  });

  it.each([
    ["NotAllowedError", "Разрешите доступ к микрофону"],
    ["NotFoundError", "Микрофон не найден"],
    ["NotReadableError", "Возможно, он занят"],
  ])("объясняет %s, сохраняя входящие голоса", async (name, message) => {
    const room = new Room();
    media.room = room;
    const voice = useVoiceStore();
    room.localParticipant.setMicrophoneEnabled.mockRejectedValueOnce(
      new DOMException("Device failed", name),
    );
    await voice.setMicrophoneEnabled(true);
    expect(voice.microphoneError).toContain(message);
    expect(voice.microphoneEnabled).toBe(false);
    expect(voice.microphonePending).toBe(false);
    expect(media.status).toBe("ready");
    expect(voice.soundEnabled).toBe(true);
    expect(document.querySelectorAll("audio")).toHaveLength(2);
    await voice.setMicrophoneEnabled(true);
    expect(voice.microphoneError).toBeNull();
    expect(voice.microphoneEnabled).toBe(true);
  });
});

describe("звук фильма при первой публикации микрофона", () => {
  const safari =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_5) AppleWebKit/605.1.15 Version/18.5 Safari/605.1.15";

  function playingMovie(userAgent: string, paused = false) {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    const room = new Room();
    media.room = room;
    const movie = document.createElement("video");
    Object.defineProperties(movie, {
      paused: { value: paused },
      seekable: { value: { length: 1, start: () => 0, end: () => 30 } },
    });
    movie.currentTime = 12;
    useVoiceStore().attachMovieOutput(movie);
    return { room, movie };
  }

  it("в Safari один раз перематывает играющий фильм локально при публикации микрофона", () => {
    const { room, movie } = playingMovie(safari);
    room.emit("localTrackPublished", { source: "camera" });
    expect(movie.currentTime).toBe(12);
    room.emit("localTrackPublished", { source: "microphone" });
    expect(movie.currentTime).toBeCloseTo(11.9);
    expect(movie.volume).toBe(1);
    room.emit("localTrackPublished", { source: "microphone" });
    expect(movie.currentTime).toBeCloseTo(11.9);
  });

  it.each([
    ["поставленный на паузу фильм", safari, true],
    ["фильм в Chrome", `${safari} Chrome/143.0`, false],
  ])("не перематывает %s", (_, userAgent, paused) => {
    const { room, movie } = playingMovie(userAgent, paused);
    room.emit("localTrackPublished", { source: "microphone" });
    expect(movie.currentTime).toBe(12);
  });
});

describe("восстановление микрофона", () => {
  async function enable() {
    media.room = new Room();
    const voice = useVoiceStore();
    await voice.setMicrophoneEnabled(true);
    return voice;
  }

  async function reconnect(room = new Room()) {
    media.room = null;
    media.status = "failed";
    await nextTick();
    media.status = "connecting";
    media.room = room;
    media.status = "ready";
    await nextTick();
    await nextTick();
    return room;
  }

  it("восстанавливает включённый микрофон после сбоя с выбранным устройством", async () => {
    const voice = await enable();
    media.preferredMicrophoneId = "headset";
    const room = await reconnect();
    expect(
      room.localParticipant.setMicrophoneEnabled,
    ).toHaveBeenCalledExactlyOnceWith(
      true,
      expect.objectContaining({ deviceId: { exact: "headset" } }),
    );
    expect(voice.microphoneEnabled).toBe(true);
    expect(voice.microphoneRestored).toBe(true);
  });

  it("восстанавливает микрофон после долгого обрыва с новым участником той же комнаты", async () => {
    const voice = await enable();
    const app = useRoomStore() as unknown as {
      connection: string;
      room: { roomId: string; you: string };
    };
    app.connection = "reconnecting";
    media.status = "connecting";
    app.room = { ...app.room, you: "new-peer" };
    media.room = new Room();
    media.status = "ready";
    await nextTick();
    expect(voice.microphoneEnabled).toBe(false);
    app.connection = "online";
    await nextTick();
    await nextTick();
    expect(voice.microphoneRestored).toBe(true);
  });

  it.each(["leave", "room-change", "muted", "no-outage"])(
    "оставляет микрофон выключенным при %s",
    async (reason) => {
      const voice = await enable();
      const app = useRoomStore() as unknown as {
        room: { roomId: string } | null;
      };
      if (reason === "muted") await voice.setMicrophoneEnabled(false);
      if (reason === "leave") {
        media.status = "off";
        const previous = app.room;
        app.room = null;
        await nextTick();
        app.room = previous;
      }
      if (reason === "room-change")
        app.room = { ...app.room, roomId: "another" };
      const room =
        reason === "no-outage" ? (media.room = new Room()) : await reconnect();
      await nextTick();
      expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
      expect(voice.microphoneEnabled).toBe(false);
      expect(voice.microphoneRestored).toBe(false);
    },
  );

  it("объясняет, что выбранное устройство пропало, и оставляет микрофон выключенным", async () => {
    const voice = await enable();
    media.preferredMicrophoneId = "headset";
    const room = new Room();
    room.localParticipant.setMicrophoneEnabled.mockRejectedValueOnce(
      new DOMException("Device missing", "OverconstrainedError"),
    );
    await reconnect(room);
    expect(voice.microphoneEnabled).toBe(false);
    expect(voice.microphoneRestored).toBe(false);
    expect(voice.microphoneError).toContain(
      "Связь восстановлена, микрофон выключен",
    );
    expect(voice.microphoneError).toContain("Выбранный микрофон недоступен");
  });
});
