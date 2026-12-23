/**
 * Пока active, браузер переспрашивает, прежде чем обновить или закрыть
 * страницу. Окно и текст его собственные, поменять их нельзя. Покажет только
 * тем, кто уже кликал по странице.
 */
import { watchEffect } from "vue";

function ask(event: BeforeUnloadEvent): void {
  event.preventDefault();
  // Safari и Chrome до версии 119 смотрят сюда
  event.returnValue = true;
}

export function useLeaveWarning(active: () => boolean): void {
  watchEffect((onCleanup) => {
    if (!active()) return;
    addEventListener("beforeunload", ask);
    onCleanup(() => removeEventListener("beforeunload", ask));
  });
}
