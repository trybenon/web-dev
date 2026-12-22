import { createPinia, disposePinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useParticipantAudio } from "./participant-audio";
import { useMediaConnection } from "./connection";

vi.mock("./connection", async () => {
  const { defineStore } = await import("pinia");
  const { shallowRef } = await import("vue");
  return {
    useMediaConnection: defineStore("media", () => ({
      room: shallowRef<unknown>(null),
      status: shallowRef("off"),
    })),
  };
});

function participant(identity: string, microphone = true) {
  return {
    identity,
    isMicrophoneEnabled: microphone,
    isSpeaking: false,
    connectionQuality: "excellent",
  };
}

class FakeRoom {
  localParticipant = participant("you");
  remoteParticipants = new Map([["friend", participant("friend", false)]]);
  handlers = new Map<string, Set<() => void>>();
  on(event: string, handler: () => void) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(handler);
  }
  off(event: string, handler: () => void) {
    this.handlers.get(event)?.delete(handler);
  }
  emit(event: string) {
    for (const handler of this.handlers.get(event) ?? []) handler();
  }
  listenerCount() {
    return [...this.handlers.values()].reduce(
      (count, handlers) => count + handlers.size,
      0,
    );
  }
}

let pinia: ReturnType<typeof createPinia>;
let media: { room: FakeRoom | null; status: string };
beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  media = useMediaConnection() as unknown as typeof media;
});
afterEach(() => disposePinia(pinia));

function connect() {
  const room = new FakeRoom();
  media.room = room;
  media.status = "ready";
  return room;
}

describe("голосовые состояния участников", () => {
  it("сопоставляет локальный и удалённый микрофоны по identity", () => {
    const audio = useParticipantAudio();
    expect(audio.statusFor("you")).toBe("unavailable");
    connect();
    expect(audio.statusFor("you")).toBe("idle");
    expect(audio.statusFor("friend")).toBe("muted");
    expect(audio.statusFor("unknown")).toBe("unavailable");
  });

  it("различает речь, молчание и mute даже при старом флаге речи", () => {
    const room = connect();
    const audio = useParticipantAudio();
    const friend = room.remoteParticipants.get("friend")!;
    friend.isMicrophoneEnabled = true;
    room.emit("trackUnmuted");
    expect(audio.statusFor("friend")).toBe("idle");
    friend.isSpeaking = true;
    room.emit("activeSpeakersChanged");
    expect(audio.statusFor("friend")).toBe("speaking");
    friend.isMicrophoneEnabled = false;
    room.emit("trackMuted");
    expect(audio.statusFor("friend")).toBe("muted");
    room.localParticipant.isSpeaking = true;
    room.emit("activeSpeakersChanged");
    expect(audio.statusFor("you")).toBe("speaking");
    room.localParticipant.isSpeaking = false;
    room.emit("activeSpeakersChanged");
    expect(audio.statusFor("you")).toBe("idle");
  });

  it("показывает отсутствие связи при её потере и восстанавливает статусы", () => {
    const room = connect();
    const audio = useParticipantAudio();
    media.status = "reconnecting";
    expect(audio.statusFor("you")).toBe("unavailable");
    expect(audio.statusFor("friend")).toBe("unavailable");
    media.status = "ready";
    expect(audio.statusFor("you")).toBe("idle");
    room.remoteParticipants.get("friend")!.connectionQuality = "lost";
    room.emit("connectionQualityChanged");
    expect(audio.statusFor("friend")).toBe("unavailable");
  });

  it("обновляет участников при подключении и уходе из LiveKit", () => {
    const room = connect();
    const audio = useParticipantAudio();
    room.remoteParticipants.set("new", participant("new"));
    room.emit("participantConnected");
    expect(audio.statusFor("new")).toBe("idle");
    room.remoteParticipants.delete("friend");
    room.emit("participantDisconnected");
    expect(audio.statusFor("friend")).toBe("unavailable");
  });

  it("после смены комнаты снимает обработчики и игнорирует старые события", () => {
    const oldRoom = connect();
    const audio = useParticipantAudio();
    const next = new FakeRoom();
    next.localParticipant = participant("other");
    media.room = next;
    expect(oldRoom.listenerCount()).toBe(0);
    const snapshot = audio.states;
    oldRoom.emit("activeSpeakersChanged");
    expect(audio.states).toBe(snapshot);
    expect(audio.statusFor("you")).toBe("unavailable");
    expect(audio.statusFor("other")).toBe("idle");
    media.room = null;
    expect(next.listenerCount()).toBe(0);
    expect(audio.statusFor("other")).toBe("unavailable");
  });
});
