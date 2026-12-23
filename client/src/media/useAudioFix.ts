/**
 * Исправление звука для выбранного фильма: состояние для интерфейса и адрес
 * готовой копии. Копия относится к одному выбору: фильм сменили или вышли
 * из комнаты — reset() останавливает работу и удаляет файл.
 */
import { nextTick, onScopeDispose, readonly, shallowRef } from "vue";
import {
  AudioFixError,
  fixAudio,
  type FixedAudio,
  type FixMethod,
} from "./audio-fix";
import { removeAbandonedCopies } from "./fixed-copies";

export type AudioFixState =
  | { status: "idle" }
  | { status: "running"; progress: number }
  | { status: "failed"; message: string }
  /** Склейка не вышла: продолжим, только если человек согласен на копию. */
  | { status: "needs-copy"; message: string }
  | { status: "done" };

export function useAudioFix() {
  const state = shallowRef<AudioFixState>({ status: "idle" });
  const url = shallowRef<string | null>(null);
  let running: AbortController | null = null;
  let copy: FixedAudio | null = null;

  void removeAbandonedCopies();

  async function start(
    source: File,
    trackNumber: number,
    method: FixMethod,
  ): Promise<void> {
    if (running || copy) return;
    const controller = new AbortController();
    running = controller;
    state.value = { status: "running", progress: 0 };

    try {
      const fixed = await fixAudio(source, {
        method,
        trackNumber,
        signal: controller.signal,
        onProgress(progress) {
          if (running === controller) {
            state.value = { status: "running", progress };
          }
        },
      });
      // отменили, пока ответ был в пути: копия уже никому не нужна
      if (running !== controller) {
        await fixed.remove();
        return;
      }
      copy = fixed;
      url.value = URL.createObjectURL(fixed.file);
      state.value = { status: "done" };
    } catch (error) {
      if (running !== controller) return;
      const known =
        error instanceof AudioFixError ? error : new AudioFixError("failed");
      state.value = {
        status: known.code === "needs-copy" ? "needs-copy" : "failed",
        message: known.message,
      };
    } finally {
      if (running === controller) running = null;
    }
  }

  function cancel(): void {
    const controller = running;
    if (!controller) return;
    running = null;
    state.value = { status: "idle" };
    controller.abort();
  }

  function reset(): void {
    cancel();
    state.value = { status: "idle" };
    const old = copy;
    const oldUrl = url.value;
    copy = null;
    url.value = null;
    if (!old || !oldUrl) return;
    // сначала плеер уходит со старого адреса, потом удаляем файл
    void nextTick(async () => {
      URL.revokeObjectURL(oldUrl);
      await old.remove();
    });
  }

  onScopeDispose(reset);

  return { state: readonly(state), url: readonly(url), start, cancel, reset };
}
