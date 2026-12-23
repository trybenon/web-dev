<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, nextTick } from "vue";
import RoomPanelClose from "./RoomPanelClose.vue";
import { useMediaConnection } from "../livekit/connection";
import { track } from "../analytics";
import { prepareChatText } from "../livekit/chat-message";
import {
  listenForChatMessages,
  sendChatMessage,
  type IncomingChatMessage,
} from "../livekit/chat-transport";

const props = defineProps<{
  peers?: readonly { peerId: string; name: string }[];
  open?: boolean;
  closable?: boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const media = useMediaConnection();
const draft = ref("");
const messageTime = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
type MessageStatus = "received" | "sending" | "sent" | "failed";

interface ChatEntry extends IncomingChatMessage {
  status: MessageStatus;
  senderName: string;
}

const messages = ref<ChatEntry[]>([]);

const messageList = ref<HTMLUListElement | null>(null);

watch([messages, () => props.open], ([entries, open], [previous, wasOpen]) => {
  const list = messageList.value;
  if (!open || !list) return;

  const nearBottom =
    list.scrollHeight - list.scrollTop - list.clientHeight <= 48;
  const last = entries.at(-1);
  const ownNewMessage = last !== previous.at(-1) && last?.status === "sending";

  if (wasOpen && !nearBottom && !ownNewMessage) return;

  void nextTick(() => {
    if (props.open) list.scrollTop = list.scrollHeight;
  });
});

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
      sentAt: message.sentAt,
    });
    setOwnStatus(message, "sent");
    setOwnStatus(message, "sent");
    track("chat_message_sent");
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
    sentAt: Date.now(),
  };

  addMessage(message, "sending");
  draft.value = "";
  void sendOwnMessage(message);
}
</script>

<template>
  <section class="room-chat" aria-label="Текстовый чат">
    <RoomPanelClose
      v-if="closable"
      class="room-chat-close"
      label="Закрыть чат"
      @close="emit('close')"
    />
    <h2>Чат</h2>

    <p v-if="media.status !== 'ready'" role="status">
      {{
        media.status === "reconnecting"
          ? "Восстанавливаем связь…"
          : "Чат пока недоступен."
      }}
    </p>

    <ul
      ref="messageList"
      class="room-panel-scroll"
      role="log"
      aria-label="Сообщения"
    >
      <li
        v-for="message in messages"
        :key="`${message.senderIdentity}:${message.messageId}`"
        :class="{ 'room-chat-own': message.status !== 'received' }"
      >
        <strong class="room-chat-author">{{ message.senderName }}</strong>
        <div class="room-chat-message-line">
          <span class="room-chat-message-text">{{ message.text }}</span>
          <time :datetime="new Date(message.sentAt).toISOString()">
            {{ messageTime.format(message.sentAt) }}
          </time>
        </div>
        <small v-if="message.status === 'sending'"> — Отправляется…</small>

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
      <button
        type="submit"
        :disabled="!canSend"
        aria-label="Отправить"
        title="Отправить"
      >
        <svg
          aria-hidden="true"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M12 19V5M5 12l7-7 7 7" />
        </svg>
      </button>
    </form>
  </section>
</template>
<style scoped src="../styles/components/RoomChat.css"></style>
