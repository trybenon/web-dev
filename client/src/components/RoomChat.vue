<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useMediaConnection } from "../livekit/connection";
import { prepareChatText } from "../livekit/chat-message";
import {
  listenForChatMessages,
  sendChatMessage,
  type IncomingChatMessage,
} from "../livekit/chat-transport";

const props = defineProps<{
  peers?: readonly { peerId: string; name: string }[];
}>();
const media = useMediaConnection();
const draft = ref("");
type MessageStatus = "received" | "sending" | "sent" | "failed";

interface ChatEntry extends IncomingChatMessage {
  status: MessageStatus;
  senderName: string;
}

const messages = ref<ChatEntry[]>([]);
const sending = ref(false);

const SEND_INTERVAL_MS = 1_000;
const coolingDown = ref(false);
let sendTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(sendTimer));

const canAttemptSend = computed(
  () =>
    media.status === "ready" &&
    media.room !== null &&
    !sending.value &&
    !coolingDown.value,
);
const canSend = computed(
  () => canAttemptSend.value && draft.value.trim() !== "",
);

function addMessage(
  message: IncomingChatMessage,
  status: MessageStatus = "received",
): void {
  if (
    messages.value.some(
      (existing) =>
        existing.senderIdentity === message.senderIdentity &&
        existing.messageId === message.messageId,
    )
  ) {
    return;
  }

  const senderName =
    props.peers?.find((peer) => peer.peerId === message.senderIdentity)?.name ??
    "Участник";

  messages.value = [
    ...messages.value,
    { ...message, senderName, status },
  ].slice(-500);
}

watch(
  () => media.room,
  (room, _previousRoom, onCleanup) => {
    if (room) onCleanup(listenForChatMessages(room, addMessage));
  },
  { immediate: true, flush: "sync" },
);

function setOwnStatus(
  message: IncomingChatMessage,
  status: MessageStatus,
): void {
  const entry = messages.value.find(
    (item) =>
      item.senderIdentity === message.senderIdentity &&
      item.messageId === message.messageId,
  );

  if (entry) entry.status = status;
}

async function sendOwnMessage(message: IncomingChatMessage): Promise<void> {
  const room = media.room;
  if (!room || !canAttemptSend.value) return;

  sending.value = true;
  coolingDown.value = true;
  sendTimer = setTimeout(() => {
    coolingDown.value = false;
  }, SEND_INTERVAL_MS);
  setOwnStatus(message, "sending");

  try {
    await sendChatMessage(room, {
      messageId: message.messageId,
      text: message.text,
    });
    setOwnStatus(message, "sent");
  } catch {
    setOwnStatus(message, "failed");
  } finally {
    sending.value = false;
  }
}

function submit(): void {
  const room = media.room;
  if (!room || !canSend.value) return;

  const message = {
    messageId: crypto.randomUUID(),
    text: prepareChatText(draft.value),
    senderIdentity: room.localParticipant.identity,
  };

  addMessage(message, "sending");
  draft.value = "";
  void sendOwnMessage(message);
}
</script>

<template>
  <section class="room-chat" aria-label="Текстовый чат">
    <h2>Чат</h2>

    <p v-if="media.status !== 'ready'" role="status">
      {{
        media.status === "reconnecting"
          ? "Восстанавливаем связь…"
          : "Чат пока недоступен."
      }}
    </p>

    <ul role="log" aria-label="Сообщения">
      <li
        v-for="message in messages"
        :key="`${message.senderIdentity}:${message.messageId}`"
      >
        <strong>{{ message.senderName }}:</strong>{{ " " }}
        <span class="room-chat-message-text">{{ message.text }}</span>
        <small v-if="message.status === 'sending'"> — Отправляется…</small>
        <span
          v-else-if="message.status === 'sent'"
          class="room-chat-sent"
          role="img"
          aria-label="Отправлено"
          title="Отправлено"
          >✓</span
        >
        <template v-else-if="message.status === 'failed'">
          <small> — Не отправлено</small>
          <button
            type="button"
            :disabled="!canAttemptSend"
            @click="sendOwnMessage(message)"
          >
            Повторить
          </button>
        </template>
      </li>
    </ul>

    <form @submit.prevent="submit">
      <input v-model="draft" aria-label="Сообщение" placeholder="Сообщение" />
      <button type="submit" :disabled="!canSend">Отправить</button>
    </form>
  </section>
</template>
<style scoped src="../styles/components/RoomChat.css"></style>
