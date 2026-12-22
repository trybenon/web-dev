// @vitest-environment jsdom

import { mount } from "@vue/test-utils";
import ElementPlus from "element-plus";
import { nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RoomVoiceControls from "./RoomVoiceControls.vue";

const setMicrophoneEnabled = vi.hoisted(() =>
  vi.fn<(enabled: boolean) => Promise<boolean>>(),
);
const voice = reactive({
  microphoneEnabled: false,
  microphonePending: false,
  microphoneError: null,
  microphoneRestored: false,
  soundEnabled: true,
  setMicrophoneEnabled,
});
vi.mock("../livekit/voice", () => ({ useVoiceStore: () => voice }));
vi.mock("../livekit/connection.ts", () => ({
  useMediaConnection: () => ({ status: "ready" }),
}));
vi.mock("../livekit/microphone-devices", () => ({
  useMicrophoneDevices: () => ({ pending: false }),
}));

let controls: ReturnType<typeof setup>;

function setup() {
  return mount(RoomVoiceControls, {
    attachTo: document.body,
    global: {
      plugins: [ElementPlus],
      stubs: { VoiceConnectionStatus: true },
    },
  });
}

function press(target: EventTarget, options: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  setMicrophoneEnabled.mockReset();
  voice.microphoneEnabled = false;
  setMicrophoneEnabled.mockImplementation(async (enabled) => {
    voice.microphoneEnabled = enabled;
    return true;
  });
  controls = setup();
});

afterEach(() => {
  controls.unmount();
  Reflect.deleteProperty(document, "fullscreenElement");
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("клавиатура голосового чата", () => {
  it("оставляет Enter и Space нативной кнопке и не забирает фокус мышью", () => {
    const button = controls.get<HTMLButtonElement>(
      ".room-voice-microphone",
    ).element;
    expect(button.tabIndex).toBe(0);
    for (const code of ["Enter", "Space"]) {
      expect(press(button, { code }).defaultPrevented).toBe(false);
    }
    const mouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    button.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);
  });

  it("заменяет уведомление о микрофоне на том же месте и продлевает показ", async () => {
    vi.useFakeTimers();
    const fullscreen = document.createElement("div");
    document.body.append(fullscreen);
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: fullscreen,
    });
    document.dispatchEvent(new Event("fullscreenchange"));
    const event = press(fullscreen, { code: "KeyM", key: "ь" });
    expect(event.defaultPrevented).toBe(true);
    expect(setMicrophoneEnabled).toHaveBeenCalledExactlyOnceWith(true);
    await nextTick();
    await nextTick();
    const notice = fullscreen.querySelector(".room-voice-notice");
    expect(notice?.textContent).toContain("Микрофон включён");

    await vi.advanceTimersByTimeAsync(2000);
    await controls.get(".room-voice-microphone").trigger("click");
    await nextTick();
    expect(fullscreen.querySelectorAll(".room-voice-notice")).toHaveLength(1);
    expect(fullscreen.querySelector(".room-voice-notice")).toBe(notice);
    expect(notice?.textContent).toContain("Микрофон выключен");

    await vi.advanceTimersByTimeAsync(1000);
    expect(fullscreen.contains(notice)).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fullscreen.querySelector(".room-voice-notice")).toBeNull();
  });

  it("оставляет M полям ввода и игнорирует повтор, композицию и сочетания", () => {
    for (const tag of ["input", "select", "textarea", "div"]) {
      const field = document.createElement(tag);
      if (tag === "div")
        Object.defineProperty(field, "isContentEditable", { value: true });
      document.body.append(field);
      expect(press(field, { code: "KeyM" }).defaultPrevented).toBe(false);
    }
    for (const option of [
      { repeat: true },
      { isComposing: true },
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
    ]) {
      press(document.body, { code: "KeyM", ...option });
    }
    expect(setMicrophoneEnabled).not.toHaveBeenCalled();
  });
});
