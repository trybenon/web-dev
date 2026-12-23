// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from "vitest";

const session = { roomId: "r1", name: "Аня", token: "t1" };

/** Web Locks на все «вкладки» теста: занятое место ждут до отказа. */
let held: Map<string, Promise<unknown>>;
beforeEach(() => {
  held = new Map();
  sessionStorage.clear();
  vi.stubGlobal("navigator", {
    locks: {
      async request(
        name: string,
        { signal }: { signal: AbortSignal },
        work: () => Promise<void>,
      ) {
        const refused = new Promise<never>((_, reject) =>
          signal.addEventListener("abort", () =>
            reject(signal.reason as Error),
          ),
        );
        refused.catch(() => undefined); // место свободно — отказа никто не ждёт
        while (held.has(name)) await Promise.race([held.get(name), refused]);
        const done = work().then(() => held.delete(name));
        held.set(name, done);
        return done;
      },
    },
  });
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new Error("долго")), ms / 100);
    return controller.signal;
  });
});

/** Новая страница: свой модуль, а sessionStorage и блокировки общие. */
async function openPage() {
  vi.resetModules();
  return import("./room-session");
}

it("после перезагрузки место возвращается", async () => {
  const before = await openPage();
  expect(before.hasSavedSession()).toBe(false);
  before.rememberSession(session);
  await vi.waitFor(() => expect(held.size).toBe(1));
  held.clear(); // страница закрылась: браузер снял блокировку

  const after = await openPage();
  expect(after.hasSavedSession()).toBe(true);
  expect(await after.takeSavedSession()).toEqual({
    ...session,
    returnable: true,
  });
});

it("копия вкладки видит, что место занято", async () => {
  (await openPage()).rememberSession(session);
  await vi.waitFor(() => expect(held.size).toBe(1));

  const copy = await openPage();
  expect(await copy.takeSavedSession()).toMatchObject({
    roomId: "r1",
    returnable: false,
  });
  expect(copy.hasSavedSession()).toBe(false);
});

it("вышли из комнаты — забываем место и отпускаем его", async () => {
  const page = await openPage();
  page.rememberSession(session);
  await vi.waitFor(() => expect(held.size).toBe(1));
  page.rememberSession(null);
  expect(await page.takeSavedSession()).toBeNull();
  await vi.waitFor(() => expect(held.size).toBe(0));
});

it("в хранилище мусор — просто показываем форму", async () => {
  sessionStorage.setItem("room-session", "{");
  const page = await openPage();
  expect(await page.takeSavedSession()).toBeNull();
  expect(page.hasSavedSession()).toBe(false);
});
