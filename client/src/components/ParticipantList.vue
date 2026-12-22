<script setup lang="ts">
import { computed } from "vue";
import type { PeerView, RoomView, SourceView } from "../sync";
import fileUnknownIcon from "../assets/room/fileUnknownIcon.svg";
import fileMatchedIcon from "../assets/room/fileMatchedIcon.svg";
import fileMismatchIcon from "../assets/room/fileMismatchIcon.svg";
import participantMicrophoneIcon from "../assets/room/participantMicrophoneIcon.svg";
import participantMicrophoneMutedIcon from "../assets/room/participantMicrophoneMutedIcon.svg";
import participantMicrophoneDisconnectedIcon from "../assets/room/participantMicrophoneDisconnectedIcon.svg";
import { useParticipantAudio } from "../livekit/participant-audio";
import { useParticipantVolume } from "../livekit/participant-volume";
import VolumeControl from "./VolumeControl.vue";

const audio = useParticipantAudio();
const volume = useParticipantVolume();
const audioLabels = {
  unavailable: "недоступен",
  muted: "выключен",
  idle: "включён",
  speaking: "активен",
};
const audioIcons = {
  unavailable: participantMicrophoneDisconnectedIcon,
  muted: participantMicrophoneMutedIcon,
  idle: participantMicrophoneIcon,
  speaking: participantMicrophoneIcon,
};

const props = defineProps<{
  peers: RoomView["peers"];
  you: RoomView["you"];
  source?: SourceView;
}>();

function getStatus(peer: PeerView): string | null {
  if (peer.connection === "reconnecting") {
    return "Переподключается";
  }

  const presence = peer.presence;
  if (!presence?.hasSource) return null;

  if (presence.playerState === "seeking") {
    return "Синхронизация";
  }

  if (presence.playerState === "buffering" || presence.readyState < 3) {
    return "Загружается";
  }

  const delay = presence.deviationMs;
  if (delay !== null && delay >= 1000) {
    return `Отстаёт на ${Math.round(delay / 1000)} с`;
  }

  return "Готов";
}

const participants = computed(() =>
  props.peers.map((peer) => {
    const audioStatus = audio.statusFor(peer.peerId);
    const check = props.source?.checks.find(
      (item) => item.peerId === peer.peerId,
    );
    let sourceStatus: string | null = null;
    if (props.source?.source) {
      sourceStatus = "Ещё не сверял";
      if (check) sourceStatus = check.ok ? "Файл совпал" : "Другой файл";
    }
    return {
      peer,
      audioStatus,
      volume: volume.volumeFor(peer.peerId),
      audioLabel: `У ${peer.name} ${audioLabels[audioStatus]} микрофон`,
      status: getStatus(peer),
      sourceStatus,
      sourceIcon: check
        ? check.ok
          ? fileMatchedIcon
          : fileMismatchIcon
        : fileUnknownIcon,
      mismatch: check?.ok === false,
    };
  }),
);
</script>

<template>
  <h2 class="participant-list-title">Участники</h2>

  <ul class="participant-list">
    <li
      v-for="{
        peer,
        audioStatus,
        volume: participantVolume,
        audioLabel,
        status,
        sourceStatus,
        sourceIcon,
        mismatch,
      } in participants"
      :key="peer.peerId"
      class="participant-list-row"
    >
      <div
        class="participant-list-heading"
        :class="{ 'participant-list-heading-self': peer.peerId === you }"
      >
        <span class="participant-list-name">
          <span class="participant-list-name-text" :title="peer.name"
            >{{ peer.name
            }}<template v-if="peer.peerId === you"> (вы)</template></span
          >
          <el-tooltip
            :content="audioLabel"
            placement="top"
            :show-arrow="false"
            popper-class="room-toolbar-tooltip"
          >
            <span
              class="participant-list-microphone"
              :class="{
                'participant-list-microphone-idle': audioStatus === 'idle',
              }"
              role="img"
              :aria-label="audioLabel"
              tabindex="0"
            >
              <img
                :src="audioIcons[audioStatus]"
                width="24"
                height="24"
                alt=""
              />
            </span>
          </el-tooltip>
        </span>
        <VolumeControl
          v-if="peer.peerId !== you"
          class="participant-list-volume"
          :model-value="participantVolume"
          :label="`Громкость ${peer.name}`"
          :sound-label="`звук ${peer.name} у себя`"
          @update:model-value="volume.setVolume(peer.peerId, $event)"
          @toggle="volume.toggleVolume(peer.peerId)"
        />
        <span class="participant-list-states">
          <el-tooltip
            v-if="sourceStatus"
            :content="sourceStatus"
            placement="top"
            :show-arrow="false"
            popper-class="room-toolbar-tooltip"
          >
            <span
              class="participant-list-source"
              :class="{ 'participant-list-mismatch': mismatch }"
              role="img"
              :aria-label="sourceStatus"
              tabindex="0"
            >
              <img :src="sourceIcon" width="22" height="26" alt="" />
            </span>
          </el-tooltip>
          <span v-if="status" class="participant-list-status" :title="status">{{
            status
          }}</span>
        </span>
      </div>
    </li>
  </ul>
</template>

<style scoped src="../styles/components/ParticipantList.css"></style>
