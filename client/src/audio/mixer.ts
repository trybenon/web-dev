export function createVoiceMixer(
  context: AudioContext,
  destination: AudioNode = context.destination,
) {
  const sources = new Map<
    MediaStreamTrack,
    {
      source: MediaStreamAudioSourceNode;
      element: HTMLAudioElement;
    }
  >();

  const output = context.createGain();
  output.connect(destination);

  function addTrack(track: MediaStreamTrack): void {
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
    source.connect(output);

    sources.set(track, { source, element });

    void element.play().catch((error) => {
      console.warn("Не удалось запустить входящий аудиопоток", error);
    });
  }

  function removeTrack(track: MediaStreamTrack): void {
    const entry = sources.get(track);
    if (!entry) return;

    entry.source.disconnect();

    entry.element.pause();
    entry.element.srcObject = null;
    entry.element.remove();

    sources.delete(track);
  }

  function setVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;

    const value = Math.min(1, Math.max(0, volume));

    output.gain.setTargetAtTime(value, context.currentTime, 0.02);
  }

  function dispose(): void {
    for (const track of sources.keys()) {
      removeTrack(track);
    }

    output.disconnect();
  }

  return { addTrack, removeTrack, setVolume, dispose };
}
