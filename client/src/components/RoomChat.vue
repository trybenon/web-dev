<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useMediaConnection } from "../livekit/connection";
import { prepareChatText } from "../livekit/chat-message";
import {
  listenForChatMessages,
  sendChatMessage,
  type IncomingChatMessage,
} from "../livekit/chat-transport";

const media = useMediaConnection();
const draft = ref("");
type MessageStatus = "received" | "sending" | "sent" | "failed";

interface ChatEntry extends IncomingChatMessage {
  status: MessageStatus;
}

const messages = ref<ChatEntry[]>([]);
const sending = ref(false);
const error = ref("");

const canSend = computed(
  () =>
    media.status === "ready" &&
    media.room !== null &&
    !sending.value &&
    draft.value.trim() !== "",
);

function addMessage(message: IncomingChatMessage): void {
  if (
    messages.value.some(
      (existing) =>
        existing.senderIdentity === message.senderIdentity &&
        existing.messageId === message.messageId,
    )
  ) {
    return;
  }

  messages.value = [...messages.value, message].slice(-500);
}

watch(
  () => media.room,
  (room, _previousRoom, onCleanup) => {
    if (room) onCleanup(listenForChatMessages(room, addMessage));
  },
  { immediate: true, flush: "sync" },
);

async function submit(): Promise<void> {
  const room = media.room;
  if (!canSend.value || !room) return;

  const originalDraft = draft.value;
  const message = {
    messageId: crypto.randomUUID(),
    text: prepareChatText(originalDraft),
    senderIdentity: room.localParticipant.identity,
  };

  sending.value = true;
  error.value = "";

  try {
    await sendChatMessage(room, message);
    addMessage(message);
    if (draft.value === originalDraft) draft.value = "";
  } catch {
    error.value = "Не удалось отправить сообщение.";
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <section aria-label="Текстовый чат">
    <h2>Чат</h2>

    <p v-if="media.status !== 'ready'" role="status">
      {{
        media.status === "reconnecting"
          ? "Восстанавливаем связь…"
          : "Чат пока недоступен."
      }}
    </p>

    <ul>
      <li
        v-for="message in messages"
        :key="`${message.senderIdentity}:${message.messageId}`"
      >
        {{ message.text }}
      </li>
    </ul>

    <form @submit.prevent="submit">
      <label>
        Сообщение
        <input v-model="draft" />
      </label>
      <button type="submit" :disabled="!canSend">Отправить</button>
    </form>

    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
