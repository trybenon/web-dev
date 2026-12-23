import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeAbandonedCopies, reserveCopy } from "./fixed-copies";

/** Хранилище и блокировки в памяти: ровно то, чем пользуется модуль. */
let files: Set<string>;
/** Имена, которые ещё держит остановленный воркер. */
let busy: Set<string>;
let locks: Set<string>;
/** Просьба хранить данные: Firefox на неё отвечает, когда нажмут кнопку. */
const persist = vi.fn(() => new Promise<boolean>(() => {}));

beforeEach(() => {
  vi.useFakeTimers();
  files = new Set();
  busy = new Set();
  locks = new Set();
  const folder = {
    async *keys() {
      yield* [...files];
    },
    async getFileHandle(name: string) {
      return { getFile: async () => new File(["копия"], name) };
    },
    async removeEntry(name: string) {
      if (busy.has(name)) {
        throw new DOMException("занят", "NoModificationAllowedError");
      }
      if (!files.delete(name)) throw new DOMException("нет", "NotFoundError");
    },
  };
  vi.stubGlobal("navigator", {
    storage: {
      persist: persist.mockClear(),
      getDirectory: async () => ({ getDirectoryHandle: async () => folder }),
    },
    locks: {
      async request(
        name: string,
        options: unknown,
        callback?: (lock: object | null) => Promise<void>,
      ) {
        const run = callback ?? (options as typeof callback)!;
        if (locks.has(name)) return run(null);
        locks.add(name);
        try {
          await run({ name });
        } finally {
          locks.delete(name);
        }
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("копии фильма в хранилище браузера", () => {
  it("копия под блокировкой, пока её не удалили", async () => {
    const copy = await reserveCopy();
    files.add(copy.name);
    expect(locks.has(`${copy.folder}/${copy.name}`)).toBe(true);
    expect((await copy.file()).name).toBe(copy.name);

    await copy.remove();
    await vi.runAllTimersAsync();
    expect(files.size).toBe(0);
    expect(locks.size).toBe(0);
  });

  it("просит разрешение на место, но ответа не ждёт", async () => {
    await expect(reserveCopy()).resolves.toBeDefined();
    expect(persist).toHaveBeenCalledOnce();
  });

  it("файл ещё занят воркером — ждём и удаляем", async () => {
    const copy = await reserveCopy();
    files.add(copy.name);
    busy.add(copy.name);
    const removed = copy.remove();
    await vi.advanceTimersByTimeAsync(120);
    expect(files.has(copy.name)).toBe(true);
    busy.clear();
    await vi.advanceTimersByTimeAsync(60);
    await removed;
    expect(files.size).toBe(0);
  });

  it("при запуске убираем брошенные копии, а чужую открытую не трогаем", async () => {
    const open = await reserveCopy();
    files.add(open.name).add("брошенная.mp4");
    await removeAbandonedCopies();
    expect([...files]).toEqual([open.name]);
  });

  it("хранилища нет — уборка молчит, а новая копия честно не создаётся", async () => {
    vi.stubGlobal("navigator", {
      storage: {
        getDirectory: () => Promise.reject(new Error("SecurityError")),
      },
    });
    await expect(removeAbandonedCopies()).resolves.toBeUndefined();
    await expect(reserveCopy()).rejects.toThrow("SecurityError");
  });
});
