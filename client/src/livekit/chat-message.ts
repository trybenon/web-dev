export const CHAT_TOPIC = "chat.message";
export const MAX_CHAT_CHARACTERS = 2_000;
export const MAX_CHAT_BYTES = 8 * 1024;

export interface ChatPayload {
  messageId: string;
  text: string;
}

export function prepareChatText(input: string): string {
  return Array.from(input.trim()).slice(0, MAX_CHAT_CHARACTERS).join("");
}

export function isValidChatText(text: string): boolean {
  return (
    text.trim().length > 0 &&
    Array.from(text).length <= MAX_CHAT_CHARACTERS &&
    new TextEncoder().encode(text).byteLength <= MAX_CHAT_BYTES
  );
}
