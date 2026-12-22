// @vitest-environment jsdom
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { effectScope, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMovieDucking, useDuckedMovieVolume } from "./ducking";
import { useVoiceStore } from "../livekit/voice";
import {
  useParticipantAudio,
  type ParticipantAudioStatus,
} from "../livekit/participant-audio";
import { useParticipantVolume } from "../livekit/participant-volume";
import { useRoomStore } from "../useRoomStore";

vi.mock("../useRoomStore", async () => {
  const { defineStore } = await import("pinia");
  const { shallowRef } = await import("vue");
  return {
    useRoomStore: defineStore("room", () => ({
      room: shallowRef({
        roomId: "one",
        you: "you",
        peers: ["you", "anna"].map((peerId) => ({ peerId })),
      }),
    })),
  };
});
vi.mock("../livekit/voice", async () => {
  const { defineStore } = await import("pinia");
  const { ref } = await import("vue");
  return {
    useVoiceStore: defineStore("voice", () => ({
      microphoneEnabled: ref(true),
      soundEnabled: ref(true),
      voicesVolume: ref(100),
    })),
  };
});
vi.mock("../livekit/participant-audio", async () => {
  const { defineStore } = await import("pinia");
  const { shallowRef } = await import("vue");
  return {
    useParticipantAudio: defineStore("participantAudio", () => {
      const states = shallowRef<ReadonlyMap<string, ParticipantAudioStatus>>(
        new Map(),
      );
      return {
        states,
        statusFor: (id: string) => states.value.get(id) ?? "unavailable",
      };
    }),
  };
});
vi.mock("../livekit/participant-volume", async () => {
  const { defineStore } = await import("pinia");
  const { shallowRef } = await import("vue");
  return {
    useParticipantVolume: defineStore("participantVolume", () => {
      const volumes = shallowRef<Readonly<Record<string, number>>>({});
      return { volumes, volumeFor: (id: string) => volumes.value[id] ?? 100 };
    }),
  };
});

let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.useFakeTimers();
  pinia = createPinia();
  setActivePinia(pinia);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16),
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
});
afterEach(() => {
  disposePinia(pinia);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function speaking(id = "anna") {
  useParticipantAudio().states = new Map([[id, "speaking"]]);
}
function silence() {
  useParticipantAudio().states = new Map();
}

describe("приглушение фильма", () => {
  it("включается отдельно и учитывает речь своего микрофона", () => {
    const ducking = useMovieDucking();
    speaking("you");
    expect(ducking.factor).toBe(1);
    ducking.enabled = true;
    expect(ducking.factor).toBe(0.3);
    ducking.enabled = false;
    expect(ducking.factor).toBe(1);
  });

  it("ждёт 500 мс тишины и отменяет восстановление при возобновлении речи", () => {
    const ducking = useMovieDucking();
    ducking.enabled = true;
    speaking();
    expect(ducking.factor).toBe(0.3);
    silence();
    vi.advanceTimersByTime(499);
    expect(ducking.factor).toBe(0.3);
    speaking();
    vi.advanceTimersByTime(1000);
    expect(ducking.factor).toBe(0.3);
    silence();
    vi.advanceTimersByTime(500);
    expect(ducking.factor).toBe(1);
  });

  it.each(["personal", "master", "output", "unknown", "microphone"])(
    "игнорирует неслышимую речь: %s",
    (reason) => {
      const ducking = useMovieDucking();
      const voice = useVoiceStore();
      if (reason === "personal") useParticipantVolume().volumes = { anna: 0 };
      if (reason === "master") voice.voicesVolume = 0;
      if (reason === "output") voice.soundEnabled = false;
      if (reason === "microphone") voice.microphoneEnabled = false;
      speaking(
        reason === "unknown"
          ? "outsider"
          : reason === "microphone"
            ? "you"
            : "anna",
      );
      ducking.enabled = true;
      expect(ducking.factor).toBe(1);
    },
  );

  it("сбрасывает удержание при смене комнаты и выходе", () => {
    const ducking = useMovieDucking();
    ducking.enabled = true;
    speaking();
    silence();
    const roomStore = useRoomStore() as unknown as {
      room: { roomId: string; you: string; peers: { peerId: string }[] } | null;
    };
    roomStore.room = { ...roomStore.room!, roomId: "other" };
    expect(ducking.factor).toBe(1);
    speaking();
    expect(ducking.factor).toBe(0.3);
    roomStore.room = null;
    expect(ducking.factor).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(ducking.factor).toBe(1);
  });

  it("плавно применяет коэффициент к текущей громкости и сохраняет значение ползунка", () => {
    const ducking = useMovieDucking();
    ducking.enabled = true;
    const video = document.createElement("video");
    video.volume = 0.5;
    const base = ref(50);
    const scope = effectScope();
    scope.run(() => useDuckedMovieVolume(ref(video), () => base.value));
    speaking();
    vi.advanceTimersByTime(64);
    expect(video.volume).toBeGreaterThan(0.15);
    expect(video.volume).toBeLessThan(0.5);
    vi.advanceTimersByTime(200);
    expect(video.volume).toBeCloseTo(0.15);
    expect(base.value).toBe(50);
    base.value = 40;
    vi.advanceTimersByTime(200);
    expect(video.volume).toBeCloseTo(0.12);
    silence();
    vi.advanceTimersByTime(800);
    expect(video.volume).toBeCloseTo(0.4);
    expect(base.value).toBe(40);
    scope.stop();
  });

  it("не зависает на незавершённой анимации в скрытой вкладке", () => {
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    const ducking = useMovieDucking();
    ducking.enabled = true;
    const video = document.createElement("video");
    const scope = effectScope();
    scope.run(() => useDuckedMovieVolume(ref(video), () => 100));
    speaking();
    vi.advanceTimersByTime(32);
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(video.volume).toBeCloseTo(0.3);
    silence();
    vi.advanceTimersByTime(500);
    expect(video.volume).toBe(1);
    scope.stop();
  });

  it("не включает звук фильма после mute и отменяет анимацию при удалении плеера", () => {
    const ducking = useMovieDucking();
    ducking.enabled = true;
    const video = document.createElement("video");
    const base = ref(100);
    const scope = effectScope();
    scope.run(() => useDuckedMovieVolume(ref(video), () => base.value));
    speaking();
    vi.advanceTimersByTime(200);
    base.value = 0;
    expect(video.volume).toBe(0);
    silence();
    vi.advanceTimersByTime(1000);
    expect(video.volume).toBe(0);
    base.value = 100;
    vi.advanceTimersByTime(32);
    scope.stop();
    const stopped = video.volume;
    vi.advanceTimersByTime(1000);
    expect(video.volume).toBe(stopped);
  });
});
