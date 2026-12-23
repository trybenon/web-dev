/**
 * Исправление выбранного фильма: состояние для интерфейса и адрес готового
 * видео. Относится к одному выбору: фильм сменили или вышли из комнаты —
 * reset() останавливает работу и убирает за собой.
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
  let ready: FixedAudio | null = null;

  void removeAbandonedCopies();

  async function start(
    source: File,
    track: { number: number; keepAudio: boolean },
    method: FixMethod,
  ): Promise<void> {
    if (running || ready) return;
    const controller = new AbortController();
    running = controller;
    state.value = { status: "running", progress: 0 };

    try {
      const fixed = await fixAudio(source, {
        method,
        trackNumber: track.number,
        keepAudio: track.keepAudio,
        signal: controller.signal,
        onProgress(progress) {
          if (running === controller) {
            state.value = { status: "running", progress };
          }
        },
      });
      // отменили, пока ответ был в пути: фильм уже никому не нужен
      if (running !== controller) {
        await fixed.remove();
        return;
      }
      ready = fixed;
      url.value = fixed.url;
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

  /** Готовый фильм с прошлой страницы: исправлять заново не нужно. */
  function restore(fixed: FixedAudio): void {
    reset();
    ready = fixed;
    url.value = fixed.url;
    state.value = { status: "done" };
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
    const old = ready;
    ready = null;
    url.value = null;
    // сначала плеер уходит со старого адреса, потом убираем то, что за ним
    if (old) void nextTick(() => old.remove());
  }

  onScopeDispose(reset);

  return {
    state: readonly(state),
    url: readonly(url),
    /** Готовая склейка, если она есть. */
    film: () => ready?.film ?? null,
    start,
    restore,
    cancel,
    reset,
  };
}
