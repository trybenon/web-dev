export function createVoiceMixer(
  context: AudioContext,
  destination: AudioNode = context.destination,
) {
  const sources = new Map<
    MediaStreamTrack,
    {
      source: MediaStreamAudioSourceNode;
      gain: GainNode;
      peerId: string;
      element: HTMLAudioElement;
    }
  >();
  const participantVolumes = new Map<string, number>();

  const output = context.createGain();
  output.connect(destination);

  function applyVolume(gain: GainNode, value: number): void {
    const now = context.currentTime;
    gain.gain.cancelScheduledValues(now);
    if (value === 0) {
      gain.gain.setValueAtTime(0, now);
    } else {
      gain.gain.setTargetAtTime(value, now, 0.02);
    }
  }

  function addTrack(track: MediaStreamTrack, peerId: string): void {
    if (track.kind !== "audio" || sources.has(track)) return;

    const stream = new MediaStream([track]);

    // Запускает обработку входящего потока в Chrome.
    // Сам элемент остаётся беззвучным.
    const element = document.createElement("audio");
    element.muted = true;
    element.autoplay = true;
    element.hidden = true;
    element.srcObject = stream;

    document.body.append(element);

    const source = context.createMediaStreamSource(stream);
    const gain = context.createGain();
    gain.gain.value = participantVolumes.get(peerId) ?? 1;
    source.connect(gain);
    gain.connect(output);

    sources.set(track, { source, gain, peerId, element });

    void element.play().catch((error) => {
      console.warn("Не удалось запустить входящий аудиопоток", error);
    });
  }

  function removeTrack(track: MediaStreamTrack): void {
    const entry = sources.get(track);
    if (!entry) return;

    entry.source.disconnect();
    entry.gain.disconnect();

    entry.element.pause();
    entry.element.srcObject = null;
    entry.element.remove();

    sources.delete(track);
  }

  function setVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;

    const value = Math.min(1, Math.max(0, volume));

    applyVolume(output, value);
  }

  function dispose(): void {
    for (const track of sources.keys()) {
      removeTrack(track);
    }

    output.disconnect();
    participantVolumes.clear();
  }

  function setParticipantVolume(peerId: string, volume: number): void {
    if (!Number.isFinite(volume)) return;
    const value = Math.min(1, Math.max(0, volume));
    participantVolumes.set(peerId, value);
    for (const entry of sources.values()) {
      if (entry.peerId === peerId) applyVolume(entry.gain, value);
    }
  }

  return { addTrack, removeTrack, setVolume, setParticipantVolume, dispose };
}
