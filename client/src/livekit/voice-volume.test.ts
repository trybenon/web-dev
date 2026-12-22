// @vitest-environment jsdom
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  setMicrophoneEnabled = vi.fn(async (enabled: boolean) => {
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
let media: { room: Room | null; status: string };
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
