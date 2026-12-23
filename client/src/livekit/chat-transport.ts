import type { Room } from "livekit-client";
import {
  CHAT_TOPIC,
  MAX_CHAT_BYTES,
  MAX_CHAT_CHARACTERS,
  isValidChatText,
  type ChatPayload,
} from "./chat-message";

const READ_TIMEOUT_MS = 5_000;
const MAX_ACTIVE_READS = 8;

export interface IncomingChatMessage extends ChatPayload {
  senderIdentity: string;
  sentAt: number;
}

export async function sendChatMessage(
  room: Room,
  message: ChatPayload & { sentAt: number },
): Promise<void> {
  if (!isValidChatText(message.text)) {
    throw new Error("Недопустимый текст сообщения");
  }

  await room.localParticipant.sendText(message.text, {
    topic: CHAT_TOPIC,
    attributes: {
      messageId: message.messageId,
      sentAt: String(message.sentAt),
    },
  });
}

function isTimestamp(value: number): boolean {
  return (
    Number.isSafeInteger(value) && value > 0 && value <= 253_402_300_799_999
  );
}

export function listenForChatMessages(
  room: Room,
  onMessage: (message: IncomingChatMessage) => void,
): () => void {
  const activeReads = new Set<AbortController>();
  let active = true;

  room.registerTextStreamHandler(CHAT_TOPIC, async (reader, participant) => {
    const messageId = reader.info.attributes?.messageId;
    if (
      !active ||
      !messageId ||
      messageId.length > 64 ||
      (reader.info.size !== undefined && reader.info.size > MAX_CHAT_BYTES) ||
      activeReads.size >= MAX_ACTIVE_READS
    ) {
      // Даже если ещё не начали читать, закрываем поток в SDK.
      await reader[Symbol.asyncIterator]().return?.();
      return;
    }

    const read = new AbortController();
    activeReads.add(read);
    const timeout = setTimeout(() => read.abort(), READ_TIMEOUT_MS);
    try {
      let text = "";
      for await (const chunk of reader.withAbortSignal(read.signal)) {
        if (text.length + chunk.length > MAX_CHAT_CHARACTERS * 2) {
          // Выход из итератора отменяет чтение в SDK.
          return;
        }
        text += chunk;
      }

      if (!active || read.signal.aborted || !isValidChatText(text)) return;

      const originalSentAt = Number(reader.info.attributes?.sentAt);
      const streamSentAt = reader.info.timestamp;
      const sentAt = isTimestamp(originalSentAt)
        ? originalSentAt
        : isTimestamp(streamSentAt)
          ? streamSentAt
          : Date.now();

      onMessage({
        sentAt,
        messageId,
        text,
        senderIdentity: participant.identity,
      });
    } catch {
      // При отмене или обрыве не показываем незавершённое сообщение.
    } finally {
      clearTimeout(timeout);
      activeReads.delete(read);
    }
  });

  return () => {
    active = false;
    room.unregisterTextStreamHandler(CHAT_TOPIC);
    for (const read of activeReads) read.abort();
  };
}
