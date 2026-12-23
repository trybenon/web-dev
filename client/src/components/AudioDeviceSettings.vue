<script setup lang="ts">
import { useMicrophoneDevices } from "../livekit/microphone-devices";
import { useMediaConnection } from "../livekit/connection";
import { useVoiceStore } from "../livekit/voice";

const microphones = useMicrophoneDevices();
const media = useMediaConnection();
const voice = useVoiceStore();

function changeMicrophone(event: Event): void {
  void microphones.selectMicrophone((event.target as HTMLSelectElement).value);
}

function changeOutput(event: Event): void {
  void voice.selectAudioOutput((event.target as HTMLSelectElement).value);
}
</script>

<template>
  <div class="audio-device-settings">
    <label
      v-if="voice.audioOutputSupported"
      class="audio-device-settings-field"
    >
      <span>Звуковой выход:</span>
      <select
        :value="voice.selectedAudioOutput"
        :disabled="voice.audioOutputPending"
        @change="changeOutput"
      >
        <option value="">Системное устройство</option>
        <option
          v-for="(device, index) in voice.audioOutputDevices"
          :key="device.deviceId"
          :value="device.deviceId"
        >
          {{ device.label || `Устройство ${index + 1}` }}
        </option>
      </select>
    </label>
    <p v-else>В этом браузере выход звука выбирается в системных настройках.</p>
    <p v-if="voice.audioOutputPending" role="status">Переключаем звук…</p>
    <p v-if="voice.audioOutputError" role="alert">
      {{ voice.audioOutputError }}
    </p>
    <label class="audio-device-settings-field">
      <span>Микрофон:</span>
      <select
        :value="microphones.selectedId"
        :disabled="
          media.status !== 'ready' ||
          microphones.pending ||
          voice.microphonePending
        "
        @change="changeMicrophone"
      >
        <option value="" disabled>Выберите микрофон</option>
        <option
          v-if="
            microphones.selectedId &&
            !microphones.microphones.some(
              (device) => device.deviceId === microphones.selectedId,
            )
          "
          :value="microphones.selectedId"
          disabled
        >
          {{
            microphones.microphones.length
              ? "Выбранный микрофон недоступен"
              : "Выбранный микрофон"
          }}
        </option>
        <option
          v-for="(device, index) in microphones.microphones"
          :key="device.deviceId"
          :value="device.deviceId"
        >
          {{ device.label || `Микрофон ${index + 1}` }}
        </option>
      </select>
    </label>
    <p v-if="microphones.pending" role="status">Переключаем микрофон…</p>
    <p v-if="microphones.error" role="alert">{{ microphones.error }}</p>
  </div>
</template>

<style scoped src="../styles/components/AudioDeviceSettings.css"></style>
