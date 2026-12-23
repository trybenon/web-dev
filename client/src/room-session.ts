/**
 * Место в комнате переживает перезагрузку страницы. Сервер и так держит его
 * 30 секунд после обрыва, нужно только показать тот же токен.
 *
 * Токен лежит в sessionStorage: он свой у каждой вкладки и исчезает вместе
 * с ней. Но копия вкладки получает и копию хранилища, а два участника с одним
 * peerId запрещены (decisions.md, 2.12). Поэтому вкладка держит на своё место
 * блокировку Web Locks: копия видит, что оно занято, и входит как новая.
 * Страница закрылась или упала — браузер снимает блокировку сам.
 */
import type { RoomSession } from "./sync";

const KEY = "room-session";
/** Старая страница может отпускать место не мгновенно. */
const SEAT_WAIT_MS = 2_000;

let seat: { token: string; free(): void } | null = null;

/** Занять место для этой вкладки. false — его держит другая. */
async function takeSeat(token: string): Promise<boolean> {
  if (seat?.token === token) return true;
  seat?.free();
  seat = null;
  try {
    await new Promise<void>((resolve, reject) => {
      const hold = () =>
        new Promise<void>((free) => {
          seat = { token, free };
          resolve();
        });
      navigator.locks
        .request(
          `room-seat/${token}`,
          { signal: AbortSignal.timeout(SEAT_WAIT_MS) },
          hold,
        )
        .catch(reject);
    });
    return true;
  } catch {
    // место занято или браузер старый: тогда не рискуем
    return false;
  }
}

/** Вошли в комнату — запомнить место, вышли (null) — забыть. */
export function rememberSession(session: RoomSession | null): void {
  if (!session) {
    seat?.free();
    seat = null;
    sessionStorage.removeItem(KEY);
    return;
  }
  sessionStorage.setItem(KEY, JSON.stringify(session));
  void takeSeat(session.token);
}

export function hasSavedSession(): boolean {
  return sessionStorage.getItem(KEY) !== null;
}

/**
 * Где мы были до перезагрузки. returnable: false — это копия вкладки:
 * комната та же, но место занято оригиналом.
 */
export async function takeSavedSession(): Promise<
  (RoomSession & { returnable: boolean }) | null
> {
  const saved = sessionStorage.getItem(KEY);
  if (!saved) return null;
  try {
    const session = JSON.parse(saved) as RoomSession;
    const returnable = await takeSeat(session.token);
    if (!returnable) sessionStorage.removeItem(KEY);
    return { ...session, returnable };
  } catch {
    sessionStorage.removeItem(KEY);
    return null;
  }
}
