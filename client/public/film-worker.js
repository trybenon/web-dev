/**
 * Посредник между <video> и страницей комнаты. Для плеера это обычный адрес
 * /film/….mp4 на сервере, который умеет отдавать файл с любого места.
 *
 * Зачем: Firefox и Safari не умеют перематывать файл, собранный из кусков,
 * если отдать его через URL.createObjectURL. Подробно — decisions.md, 6.3.
 *
 * Во время просмотра воркер ничего не хранит и файлов не читает, байты просит
 * у страницы (film-url.ts). Поэтому браузер может остановить его в любой
 * момент: новый экземпляр продолжит с того же места.
 *
 * Вторая работа — пронести фильм через перезагрузку страницы (film-return.ts):
 * старая страница отдаёт его, закрываясь, новая через секунду забирает.
 */

/**
 * Больше за раз не отдаём, даже если просят файл до конца: за остальным
 * плеер придёт сам. Длинный ответ оборвался бы вместе с воркером.
 */
const PIECE_BYTES = 4 * 1024 * 1024;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);

/** Фильмы между двумя страницами. Это ссылки на файлы, а не их содержимое. */
const kept = new Map();
/** Сервер держит место в комнате столько же. */
const KEEP_MS = 30_000;

self.addEventListener("message", (event) => {
  const { type, id, film } = event.data;
  if (type === "film-keep") {
    kept.set(id, film);
    // waitUntil не даёт браузеру остановить воркер, пока фильм не забрали
    event.waitUntil(
      new Promise((resolve) => setTimeout(resolve, KEEP_MS)).then(() =>
        kept.delete(id),
      ),
    );
  } else if (type === "film-take") {
    event.ports[0].postMessage(kept.get(id) ?? null);
    kept.delete(id);
  } else if (event.data === "claim") {
    // после Ctrl+Shift+R страница открывается без воркера и просит её взять.
    // Остальные сообщения нужны, только чтобы браузер не усыплял воркер
    event.waitUntil(self.clients.claim());
  }
});

self.addEventListener("fetch", (event) => {
  const { origin, pathname } = new URL(event.request.url);
  if (origin !== self.location.origin) return;
  const id = /^\/film\/([\w-]+)\.mp4$/.exec(pathname)?.[1];
  // все остальные запросы идут на сервер, как будто воркера нет
  if (id) event.respondWith(serve(event, id));
});

/** «bytes=10-20» → с 10 до 21, конец не включая; «bytes=10-» → до конца. */
function parseRange(header) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(header ?? "");
  if (!match) return { start: 0, end: Infinity };
  return {
    start: Number(match[1]),
    end: match[2] ? Number(match[2]) + 1 : Infinity,
  };
}

/** Ответ страницы: { bytes, size } или null, если фильма уже нет. */
function askPage(page, request) {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => {
      port1.close();
      resolve(data);
    };
    page.postMessage({ type: "film-read", ...request }, [port2]);
  });
}

/** Байты есть только у той вкладки, где открыт этот фильм. */
async function readFilm(event, request) {
  const own = event.clientId && (await self.clients.get(event.clientId));
  // не все браузеры говорят, чей это запрос видео: тогда спрашиваем всех
  const pages = own ? [own] : await self.clients.matchAll({ type: "window" });
  for (const page of pages) {
    const answer = await askPage(page, request);
    if (answer) return answer;
  }
  return null;
}

async function serve(event, id) {
  const { start, end } = parseRange(event.request.headers.get("range"));
  const answer = await readFilm(event, {
    id,
    start,
    end: Math.min(end, start + PIECE_BYTES),
  });
  if (!answer) return new Response(null, { status: 404 });

  const { bytes, size } = answer;
  if (bytes.byteLength === 0) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  }
  const last = start + bytes.byteLength - 1;
  return new Response(bytes, {
    status: 206,
    headers: {
      "Content-Type": "video/mp4",
      "Accept-Ranges": "bytes",
      "Content-Length": String(bytes.byteLength),
      "Content-Range": `bytes ${start}-${last}/${size}`,
    },
  });
}
