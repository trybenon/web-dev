// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVoiceMixer } from "./mixer";

class Node {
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
function audioContext() {
  const gains: Node[] = [];
  const sources: Node[] = [];
  const param = () => ({ value: 0 });
  const limiter = Object.assign(new Node(), {
    threshold: param(),
    knee: param(),
    ratio: param(),
    attack: param(),
    release: param(),
  });
  const context = {
    destination: new Node(),
    currentTime: 0,
    createGain: () => {
      const node = new Node();
      gains.push(node);
      return node;
    },
    createDynamicsCompressor: () => limiter,
    createMediaStreamSource: () => {
      const node = new Node();
      sources.push(node);
      return node;
    },
  };
  return {
    context: context as unknown as AudioContext,
    gains,
    limiter,
    sources,
  };
}
const track = (id: string) => ({ id, kind: "audio" }) as MediaStreamTrack;
beforeEach(() => {
  vi.stubGlobal(
    "MediaStream",
    class {
      readonly tracks: MediaStreamTrack[];
      constructor(tracks: MediaStreamTrack[]) {
        this.tracks = tracks;
      }
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("микшер с персональными уровнями", () => {
  it("пропускает каждый трек через личный gain, а затем общий", () => {
    const { context, gains, limiter, sources } = audioContext();
    const mixer = createVoiceMixer(context);
    mixer.setParticipantVolume("anna", 0.5);
    mixer.addTrack(track("anna-1"), "anna");
    mixer.addTrack(track("boris-1"), "boris");
    expect(sources[0].connect).toHaveBeenCalledWith(gains[1]);
    expect(gains[1].connect).toHaveBeenCalledWith(gains[0]);
    // сумма голосов идёт через ограничитель, иначе хором они хрипят
    expect(gains[0].connect).toHaveBeenCalledWith(limiter);
    expect(limiter.connect).toHaveBeenCalledWith(context.destination);
    expect(gains[1].gain.value).toBe(0.5);
    expect(gains[2].gain.value).toBe(1);
    mixer.setVolume(0.4);
    expect(gains[0].gain.value).toBe(0.4);
    expect(gains[1].gain.value).toBe(0.5);
    mixer.setParticipantVolume("anna", 0);
    expect(gains[1].gain.value).toBe(0);
    expect(gains[1].gain.cancelScheduledValues).toHaveBeenCalledWith(0);
    expect(gains[1].gain.setValueAtTime).toHaveBeenCalledWith(0, 0);
    expect(gains[2].gain.value).toBe(1);
    mixer.setVolume(0);
    expect(gains[0].gain.setValueAtTime).toHaveBeenCalledWith(0, 0);
    mixer.dispose();
  });

  it("сохраняет mute для заменённого трека и освобождает старую цепочку", () => {
    const { context, gains, sources } = audioContext();
    const mixer = createVoiceMixer(context);
    const old = track("old");
    mixer.addTrack(old, "anna");
    mixer.addTrack(old, "anna");
    expect(sources).toHaveLength(1);
    mixer.setParticipantVolume("anna", 0);
    mixer.removeTrack(old);
    expect(sources[0].disconnect).toHaveBeenCalledOnce();
    expect(gains[1].disconnect).toHaveBeenCalledOnce();
    mixer.addTrack(track("new"), "anna");
    expect(gains[2].gain.value).toBe(0);
    expect(document.querySelectorAll("audio")).toHaveLength(1);
    mixer.dispose();
    expect(document.querySelectorAll("audio")).toHaveLength(0);
  });
});
