import type { Room } from "livekit-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHAT_TOPIC, MAX_CHAT_BYTES } from "./chat-message";
import { listenForChatMessages } from "./chat-transport";

type Handler = Parameters<Room["registerTextStreamHandler"]>[1];
type Reader = Parameters<Handler>[0];

function setup() {
  const registerTextStreamHandler = vi.fn<Room["registerTextStreamHandler"]>();
  const unregisterTextStreamHandler =
    vi.fn<Room["unregisterTextStreamHandler"]>();
  const room = { registerTextStreamHandler, unregisterTextStreamHandler };
  const onMessage = vi.fn();
  const dispose = listenForChatMessages(room as unknown as Room, onMessage);
  const handler = registerTextStreamHandler.mock.calls[0]![1];
  return { handler, onMessage, dispose, unregisterTextStreamHandler };
}

function mockReader(info: { size?: number } = {}) {
  const cancel = vi.fn(async () => ({ done: true as const, value: undefined }));
  const withAbortSignal = vi.fn((signal: AbortSignal) => ({
    async *[Symbol.asyncIterator]() {
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            void cancel();
            reject(signal.reason);
          },
          { once: true },
        );
      });
      yield "";
    },
  }));
  const reader = {
    info: { ...info, attributes: { messageId: "id-1" } },
    withAbortSignal,
    [Symbol.asyncIterator]: () => ({ return: cancel }),
  } as unknown as Reader;
  return { reader, cancel, withAbortSignal };
}

describe("chat stream cleanup", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["1766500000000", 1766500000000],
    ["invalid", 1766500002000],
    [undefined, 1766500002000],
  ])(
    "uses the original send time or falls back to the stream header (%s)",
    async (sentAt, expected) => {
      const { handler, onMessage, dispose } = setup();
      const reader = {
        info: {
          timestamp: 1766500002000,
          attributes: { messageId: "id-1", sentAt },
        },
        withAbortSignal: () =>
          (async function* () {
            yield "Привет";
          })(),
      } as unknown as Reader;

      await handler(reader, { identity: "peer" });

      expect(onMessage).toHaveBeenCalledWith({
        messageId: "id-1",
        senderIdentity: "peer",
        text: "Привет",
        sentAt: expected,
      });
      dispose();
    },
  );

  it("cancels a rejected stream without reading it", async () => {
    const { handler, onMessage, dispose } = setup();
    const { reader, cancel, withAbortSignal } = mockReader({
      size: MAX_CHAT_BYTES + 1,
    });

    await handler(reader, { identity: "peer" });

    expect(cancel).toHaveBeenCalledOnce();
    expect(withAbortSignal).not.toHaveBeenCalled();
    expect(onMessage).not.toHaveBeenCalled();
    dispose();
  });

  it("aborts an unfinished read when its time limit is reached", async () => {
    vi.useFakeTimers();
    const { handler, onMessage, dispose } = setup();
    const { reader, cancel } = mockReader();

    const reading = handler(reader, { identity: "peer" });
    await vi.advanceTimersByTimeAsync(5_000);
    await reading;

    expect(cancel).toHaveBeenCalledOnce();
    expect(onMessage).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });

  it("aborts all active reads when the listener is removed", async () => {
    vi.useFakeTimers();
    const { handler, onMessage, dispose, unregisterTextStreamHandler } =
      setup();
    const first = mockReader();
    const second = mockReader();

    const reads = [
      handler(first.reader, { identity: "a" }),
      handler(second.reader, { identity: "b" }),
    ];
    dispose();
    await Promise.all(reads);

    expect(unregisterTextStreamHandler).toHaveBeenCalledWith(CHAT_TOPIC);
    expect(first.cancel).toHaveBeenCalledOnce();
    expect(second.cancel).toHaveBeenCalledOnce();
    expect(onMessage).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
