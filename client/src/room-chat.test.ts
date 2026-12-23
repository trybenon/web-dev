// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { useMediaConnection } from "./livekit/connection";
import { track } from "./analytics";
import RoomChat from "./components/RoomChat.vue";

const transport = vi.hoisted(() => ({
  send: vi.fn(),
  listen: vi.fn(),
}));

vi.mock("./analytics", () => ({ track: vi.fn() }));

vi.mock("./livekit/chat-transport", () => ({
  sendChatMessage: transport.send,
  listenForChatMessages: transport.listen,
}));

vi.mock("./livekit/connection", async () => {
  const { reactive } = await import("vue");

  const media = reactive({
    status: "ready",
    room: { localParticipant: { identity: "gleb" } },
  });

  return { useMediaConnection: () => media };
});

describe("RoomChat", () => {
  it("сохраняет черновик и блокирует отправку при переподключении", async () => {
    transport.send.mockClear();
    transport.listen.mockReturnValue(() => {});

    const media = useMediaConnection();
    const chat = mount(RoomChat);

    try {
      const input = chat.get<HTMLInputElement>("input");
      const button = chat.get<HTMLButtonElement>('button[type="submit"]');

      await input.setValue("ещё не отправил");
      expect(button.element.disabled).toBe(false);

      media.status = "reconnecting";
      await flushPromises();

      expect(button.element.disabled).toBe(true);
      await chat.get("form").trigger("submit");
      expect(transport.send).not.toHaveBeenCalled();
      expect(input.element.value).toBe("ещё не отправил");

      media.status = "ready";
      await flushPromises();

      expect(button.element.disabled).toBe(false);
      expect(input.element.value).toBe("ещё не отправил");
    } finally {
      chat.unmount();
      media.status = "ready";
    }
  });

  it("обрезает сообщение до 2000 символов перед отправкой", async () => {
    transport.send.mockReset();
    transport.send.mockResolvedValue(undefined);
    transport.listen.mockReturnValue(() => {});

    const chat = mount(RoomChat);
    try {
      await chat.get("input").setValue("а".repeat(2001));
      await chat.get("form").trigger("submit");
      await flushPromises();

      expect(transport.send).toHaveBeenCalledTimes(1);
      expect(transport.send.mock.calls[0]?.[1]).toMatchObject({
        text: "а".repeat(2000),
      });
    } finally {
      chat.unmount();
    }
  });

  it("показывает HTML из сообщения как обычный текст", async () => {
    transport.listen.mockClear();
    transport.listen.mockReturnValue(() => {});

    const chat = mount(RoomChat);
    try {
      const receive = transport.listen.mock.calls[0]?.[1];
      const text = "<script>пример</script>";

      receive({
        senderIdentity: "vlad",
        messageId: "message-2",
        sentAt: 1766500000000,
        text,
      });
      await flushPromises();

      expect(chat.get(".room-chat-message-text").text()).toBe(text);
      expect(chat.find("script").exists()).toBe(false);
    } finally {
      chat.unmount();
    }
  });

  it("повторяет неудачную отправку с тем же ID", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    transport.send.mockReset();
    vi.mocked(track).mockClear();
    transport.send
      .mockRejectedValueOnce(new Error("Соединение оборвалось"))
      .mockResolvedValueOnce(undefined);
    transport.listen.mockReturnValue(() => {});

    const chat = mount(RoomChat);
    try {
      await chat.get("input").setValue("привет");
      await chat.get("form").trigger("submit");
      await flushPromises();

      expect(chat.get("li").text()).toContain("Не отправлено");
      expect(track).not.toHaveBeenCalled();

      const retry = chat.get('button[type="button"]');
      expect(retry.text()).toBe("Повторить");
      expect(retry.element).toHaveProperty("disabled", true);
      await chat.get("input").setValue("следующее");
      await chat.get("form").trigger("submit");
      await retry.trigger("click");
      expect(transport.send).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(999);
      expect(retry.element).toHaveProperty("disabled", true);
      await vi.advanceTimersByTimeAsync(1);
      expect(retry.element).toHaveProperty("disabled", false);
      await retry.trigger("click");
      await flushPromises();

      expect(transport.send).toHaveBeenCalledTimes(2);
      expect(track).toHaveBeenCalledExactlyOnceWith("chat_message_sent");
      const firstMessage = transport.send.mock.calls[0]?.[1];
      const retriedMessage = transport.send.mock.calls[1]?.[1];
      expect(firstMessage).toMatchObject({
        messageId: expect.any(String),
        sentAt: expect.any(Number),
        text: "привет",
      });
      expect(retriedMessage).toEqual(firstMessage);
      expect(chat.findAll("li")).toHaveLength(1);
      expect(chat.get("li").classes()).toContain("room-chat-own");
      expect(chat.find('button[type="button"]').exists()).toBe(false);
    } finally {
      chat.unmount();
      vi.useRealTimers();
    }
  });

  it("показывает повторно полученное сообщение только один раз", async () => {
    transport.listen.mockClear();
    transport.listen.mockReturnValue(() => {});

    const chat = mount(RoomChat, {
      props: { peers: [{ peerId: "vlad", name: "Влад" }] },
    });
    try {
      const receive = transport.listen.mock.calls[0]?.[1];
      const message = {
        senderIdentity: "vlad",
        messageId: "message-1",
        sentAt: 1766500000000,
        text: "привет",
      };

      receive(message);
      receive({ ...message });
      await flushPromises();

      expect(chat.findAll("li")).toHaveLength(1);
      expect(chat.get(".room-chat-message-text").text()).toBe("привет");
      expect(chat.get("time").attributes("datetime")).toBe(
        new Date(message.sentAt).toISOString(),
      );
      expect(chat.get("li strong").text()).toBe("Влад");
      expect(chat.get("li").classes()).not.toContain("room-chat-own");
    } finally {
      chat.unmount();
    }
  });
});
