import type { Room } from "livekit-client";
import {
  CHAT_TOPIC,
  MAX_CHAT_BYTES,
  MAX_CHAT_CHARACTERS,
  isValidChatText,
  type ChatPayload,
} from "./chat-message";

export interface IncomingChatMessage extends ChatPayload {
  senderIdentity: string;
}

export async function sendChatMessage(
  room: Room,
  message: ChatPayload,
): Promise<void> {
  if (!isValidChatText(message.text)) {
    throw new Error("Недопустимый текст сообщения");
  }

  await room.localParticipant.sendText(message.text, {
    topic: CHAT_TOPIC,
    attributes: { messageId: message.messageId },
  });
}

export function listenForChatMessages(
  room: Room,
  onMessage: (message: IncomingChatMessage) => void,
): () => void {
  let active = true;

  room.registerTextStreamHandler(CHAT_TOPIC, async (reader, participant) => {
    try {
      const messageId = reader.info.attributes?.messageId;

      if (!messageId || messageId.length > 64) return;
      if (reader.info.size !== undefined && reader.info.size > MAX_CHAT_BYTES) {
        return;
      }

      let text = "";
      for await (const chunk of reader) {
        if (!active || text.length + chunk.length > MAX_CHAT_CHARACTERS * 2) {
          return;
        }
        text += chunk;
      }

      if (!active || !isValidChatText(text)) return;

      onMessage({
        messageId,
        text,
        senderIdentity: participant.identity,
      });
    } catch {
      // Если поток оборвался, не показываем половину сообщения.
    }
  });

  return () => {
    active = false;
    room.unregisterTextStreamHandler(CHAT_TOPIC);
  };
}
