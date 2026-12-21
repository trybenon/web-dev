// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import RoomChat from "./components/RoomChat.vue";

const transport = vi.hoisted(() => ({
  send: vi.fn(),
  listen: vi.fn(),
}));

vi.mock("./livekit/chat-transport", () => ({
  sendChatMessage: transport.send,
  listenForChatMessages: transport.listen,
}));

vi.mock("./livekit/connection", () => ({
  useMediaConnection: () => ({
    status: "ready",
    room: { localParticipant: { identity: "gleb" } },
  }),
}));

describe("RoomChat", () => {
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

      receive({ senderIdentity: "vlad", messageId: "message-2", text });
      await flushPromises();

      expect(chat.get("li").text()).toBe(text);
      expect(chat.find("script").exists()).toBe(false);
    } finally {
      chat.unmount();
    }
  });

  it("повторяет неудачную отправку с тем же ID", async () => {
    transport.send.mockReset();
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

      const retry = chat.get('button[type="button"]');
      expect(retry.text()).toBe("Повторить");
      await retry.trigger("click");
      await flushPromises();

      expect(transport.send).toHaveBeenCalledTimes(2);
      const firstMessage = transport.send.mock.calls[0]?.[1];
      const retriedMessage = transport.send.mock.calls[1]?.[1];
      expect(firstMessage).toMatchObject({
        messageId: expect.any(String),
        text: "привет",
      });
      expect(retriedMessage).toEqual(firstMessage);
      expect(chat.findAll("li")).toHaveLength(1);
      expect(chat.get("li").text()).toContain("Отправлено");
    } finally {
      chat.unmount();
    }
  });

  it("показывает повторно полученное сообщение только один раз", async () => {
    transport.listen.mockClear();
    transport.listen.mockReturnValue(() => {});

    const chat = mount(RoomChat);
    try {
      const receive = transport.listen.mock.calls[0]?.[1];
      const message = {
        senderIdentity: "vlad",
        messageId: "message-1",
        text: "привет",
      };

      receive(message);
      receive({ ...message });
      await flushPromises();

      expect(chat.findAll("li")).toHaveLength(1);
      expect(chat.get("li").text()).toBe("привет");
    } finally {
      chat.unmount();
    }
  });
});
