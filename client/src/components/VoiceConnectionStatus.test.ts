// @vitest-environment jsdom
import { mount } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import ElementPlus from "element-plus";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VoiceConnectionStatus from "./VoiceConnectionStatus.vue";
import { useMediaConnection } from "../livekit/connection";
import { useRoomStore } from "../useRoomStore";

vi.mock("../livekit/connection", async () => {
  const { defineStore } = await import("pinia");
  const { shallowRef } = await import("vue");
  return {
    useMediaConnection: defineStore("media", () => {
      const status = shallowRef("failed");
      const error = shallowRef<unknown>({
        code: "media_unavailable",
        message: "Internal SDK details",
      });
      return {
        status,
        error,
        connect: async () => {
          status.value = "connecting";
          error.value = null;
        },
      };
    }),
  };
});
vi.mock("../useRoomStore", async () => {
  const { defineStore } = await import("pinia");
  const { shallowRef } = await import("vue");
  return {
    useRoomStore: defineStore("room", () => ({
      room: shallowRef({ roomId: "room" }),
      connection: shallowRef("online"),
    })),
  };
});

let pinia: ReturnType<typeof createPinia>;
let wrapper: ReturnType<typeof mount<typeof VoiceConnectionStatus>>;
beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
});
afterEach(() => {
  wrapper?.unmount();
  disposePinia(pinia);
  vi.restoreAllMocks();
});
function render() {
  wrapper = mount(VoiceConnectionStatus, {
    global: { plugins: [pinia, ElementPlus] },
  });
}

describe("ошибка голосовой связи и повтор", () => {
  it("показывает понятную ошибку вместо внутреннего текста SDK", () => {
    render();
    expect(wrapper.get('[role="alert"]').text()).toContain(
      "Не удалось подключиться",
    );
    expect(wrapper.text()).not.toContain("Internal SDK details");
    expect(wrapper.get("button").text()).toBe("Повторить подключение");
    expect(wrapper.get("button").attributes("disabled")).toBeUndefined();
  });

  it("один раз вызывает подключение и заменяет ошибку статусом ожидания", async () => {
    const media = useMediaConnection();
    const connect = vi.spyOn(media, "connect");
    render();
    const retry = wrapper.get("button");
    await retry.trigger("click");
    await retry.trigger("click");
    expect(connect).toHaveBeenCalledOnce();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toBe(
      "Подключаем голосовую связь…",
    );
    expect(wrapper.find("button").exists()).toBe(false);
  });

  it("дожидается восстановления основного соединения перед запросом токена", async () => {
    const roomStore = useRoomStore() as unknown as { connection: string };
    const connect = vi.spyOn(useMediaConnection(), "connect");
    roomStore.connection = "reconnecting";
    render();
    expect(wrapper.get("button").attributes("disabled")).toBeDefined();
    expect(wrapper.text()).toContain(
      "Дождитесь восстановления связи с комнатой",
    );
    await wrapper.get("button").trigger("click");
    expect(connect).not.toHaveBeenCalled();
    roomStore.connection = "online";
    await wrapper.vm.$nextTick();
    expect(wrapper.get("button").attributes("disabled")).toBeUndefined();
  });

  it("отражает автоматическое восстановление и скрывается при успешном входе", async () => {
    const media = useMediaConnection();
    media.status = "reconnecting";
    render();
    expect(wrapper.get('[role="status"]').text()).toBe(
      "Восстанавливаем голосовую связь…",
    );
    expect(wrapper.find("button").exists()).toBe(false);
    media.status = "ready";
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toBe("");
  });
});
