/**
 * Исправленные копии фильмов в приватном хранилище браузера (OPFS).
 *
 * Копия весит как сам фильм, а пользователь эту папку не видит, поэтому
 * убираем за собой сами. Копия живёт, пока её фильм выбран в этой вкладке.
 * Если вкладку закрыли или браузер упал, файл остаётся, и его удаляет
 * следующий запуск (removeAbandonedCopies).
 *
 * Чтобы не удалить копию, которую смотрят в соседней вкладке, вкладка держит
 * на неё блокировку Web Locks. Вкладка закрылась — браузер отпустил блокировку
 * сам, даже после сбоя.
 */

const FOLDER = "fixed-audio";
/** Воркер отпускает файл не мгновенно: ждём до REMOVE_ATTEMPTS × REMOVE_PAUSE_MS. */
const REMOVE_ATTEMPTS = 40;
const REMOVE_PAUSE_MS = 50;

export interface FixedCopy {
  /** Папка и имя файла в хранилище — воркер открывает его сам. */
  readonly folder: string;
  readonly name: string;
  file(): Promise<File>;
  /** Удалить копию и отпустить блокировку. Не бросает: это уборка. */
  remove(): Promise<void>;
}

const lockName = (name: string) => `${FOLDER}/${name}`;

async function openFolder(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(FOLDER, { create: true });
}

/** Блокировка держится, пока не вызовут возвращённую функцию. */
function holdLock(name: string): Promise<() => void> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(
        lockName(name),
        () => new Promise<void>((release) => resolve(release)),
      )
      .catch(reject);
  });
}

async function removeFile(
  folder: FileSystemDirectoryHandle,
  name: string,
): Promise<void> {
  for (let attempt = 1; attempt <= REMOVE_ATTEMPTS; attempt++) {
    try {
      await folder.removeEntry(name);
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") {
        return;
      }
      // файл ещё занят остановленным воркером — чуть подождём
      await new Promise((resolve) => setTimeout(resolve, REMOVE_PAUSE_MS));
    }
  }
}

/** Занять имя для новой копии. Сам файл создаёт воркер. */
export async function reserveCopy(): Promise<FixedCopy> {
  const folder = await openFolder();
  // Firefox даёт сайту не больше 10 ГБ, пока человек не разрешит хранить
  // данные, а с разрешением — до половины диска. Ответа не ждём: копия уже
  // может писаться, а без разрешения хватит места фильму поменьше
  void navigator.storage.persist().catch(() => false);
  const name = `${crypto.randomUUID()}.mp4`;
  const release = await holdLock(name);

  return {
    folder: FOLDER,
    name,
    file: async () => (await folder.getFileHandle(name)).getFile(),
    async remove() {
      await removeFile(folder, name);
      release();
    },
  };
}

/** Удалить копии, которые остались от закрытых вкладок. */
export async function removeAbandonedCopies(): Promise<void> {
  try {
    const folder = await openFolder();
    const names: string[] = [];
    for await (const name of folder.keys()) names.push(name);
    await Promise.all(
      names.map((name) =>
        // ifAvailable: блокировка занята — копию кто-то смотрит, не трогаем
        navigator.locks.request(
          lockName(name),
          { ifAvailable: true },
          async (lock) => {
            if (lock) await removeFile(folder, name);
          },
        ),
      ),
    );
  } catch {
    // хранилища нет (приватное окно, старый браузер) — убирать нечего
  }
}
