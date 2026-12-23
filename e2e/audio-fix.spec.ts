/**
 * «Исправить звук» от начала до конца: настоящий фильм со звуком AC-3, который
 * браузер не играет, настоящая переделка в воркере и подмена в комнате.
 * Чиним склейкой, без копии на диске. Не вышло — копией, но сначала спросив.
 *
 * Firefox и Safari здесь изображает Chromium с их именем: приложение отдаёт
 * фильм через Service Worker, как им. Сами браузеры проверяем руками.
 */
import { readFileSync } from "node:fs";
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";

const FILM = "e2e/fixtures/silent-ac3.mkv";
const FILM_MP4 = "e2e/fixtures/silent-ac3.mp4";
/** VP9 и Opus: и то и другое браузер играет, мешать может только сам MKV. */
const FILM_OPUS = "e2e/fixtures/opus.mkv";

/** Перекодирование грузит процессор: на медленной машине CI идёт дольше. */
const FIX_TIMEOUT_MS = 15_000;

const FIREFOX =
  "Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0";
const SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15";

const video = (page: Page) => page.locator(".room-player video");
const panel = (page: Page) => page.locator(".audio-fix");

function sample(page: Page) {
  return video(page).evaluate((el: HTMLVideoElement) => ({
    at: performance.timeOrigin + performance.now(),
    positionMs: el.currentTime * 1000,
    paused: el.paused,
    // счётчик есть только в Chromium: ноль — звук не декодируется
    audioBytes: (el as unknown as { webkitAudioDecodedByteCount: number })
      .webkitAudioDecodedByteCount,
  }));
}

/** Насколько b отстаёт от a: позиция a пересчитана на момент замера b. */
async function gapMs(a: Page, b: Page): Promise<number> {
  const first = await sample(a);
  const second = await sample(b);
  return first.positionMs + (second.at - first.at) - second.positionMs;
}

/** Копии, которые лежат в хранилище браузера. */
function storedCopies(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle("fixed-audio", {
      create: true,
    });
    const names: string[] = [];
    for await (const name of (
      folder as unknown as { keys(): AsyncIterable<string> }
    ).keys()) {
      names.push(name);
    }
    return names;
  });
}

async function openPage(browser: Browser, url: string): Promise<Page> {
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

async function createRoom(page: Page, name: string): Promise<void> {
  await page.getByRole("textbox", { name: "Имя", exact: true }).fill(name);
  await page.getByRole("button", { name: "Создать комнату" }).click();
}

type Film = Parameters<Locator["setInputFiles"]>[0];

async function chooseFilm(page: Page, film: Film = FILM): Promise<void> {
  await page.locator('input[type="file"]').first().setInputFiles(film);
  await expect(panel(page)).toContainText("русский · Dolby Digital");
}

async function playWithSound(page: Page): Promise<void> {
  await page.locator(".room-player").hover();
  await page.getByRole("button", { name: "Играть", exact: true }).click();
  await expect
    .poll(async () => (await sample(page)).audioBytes, { timeout: 10_000 })
    .toBeGreaterThan(0);
}

test("исправленный звук появляется посреди просмотра, комната не встаёт", async ({
  browser,
}) => {
  test.setTimeout(60_000);

  const a = await openPage(browser, "/");
  await createRoom(a, "Первый");
  await chooseFilm(a);
  await a.getByRole("button", { name: "Скопировать ссылку" }).click();
  const invite = await a.evaluate(() => navigator.clipboard.readText());

  const b = await openPage(browser, invite);
  await b.getByRole("textbox", { name: "Имя", exact: true }).fill("Второй");
  await b.getByRole("button", { name: "Присоединиться" }).click();
  await chooseFilm(b);

  // второй оставляет как есть: предложение больше не мешает
  await b.getByRole("button", { name: "Оставить как есть" }).click();
  await expect(panel(b)).toHaveCount(0);

  await a.locator(".room-player").hover();
  await a.getByRole("button", { name: "Играть", exact: true }).click();
  await expect
    .poll(async () => (await sample(b)).positionMs, { timeout: 15_000 })
    .toBeGreaterThan(1_000);
  expect((await sample(a)).audioBytes).toBe(0);
  await video(b).evaluate((el: HTMLVideoElement) => {
    el.dataset.pauses = "0";
    el.addEventListener("pause", () => {
      el.dataset.pauses = String(Number(el.dataset.pauses) + 1);
    });
  });

  const silentUrl = await video(a).getAttribute("src");
  await a.getByRole("button", { name: "Исправить звук" }).click();
  await expect(a.getByText("Звук исправлен")).toBeVisible({
    timeout: FIX_TIMEOUT_MS,
  });
  await expect(video(a)).not.toHaveAttribute("src", silentUrl!);
  await expect(panel(a)).toHaveCount(0);

  // звук пошёл, позиция сошлась, второй участник ничего не заметил
  await expect
    .poll(async () => (await sample(a)).audioBytes, { timeout: 10_000 })
    .toBeGreaterThan(0);
  await expect
    .poll(async () => Math.abs(await gapMs(a, b)), { timeout: 10_000 })
    .toBeLessThan(500);
  // перед стартом плеер на миг встаёт на нужное место и ждёт общей команды
  await expect.poll(async () => (await sample(a)).paused).toBe(false);
  await expect(video(b)).toHaveAttribute("data-pauses", "0");
  await expect(a.locator(".room-view-source-confirmation")).toHaveCount(0);
  // видео осталось в исходном файле: на диск ничего не записали
  expect(await storedCopies(a)).toEqual([]);

  // играющее видео в забытом окне отнимало бы процессор у следующих тестов
  for (const page of [a, b]) await page.context().close();
});

test("MP4 тоже чиним без копии", async ({ page }) => {
  await page.goto("/");
  await createRoom(page, "Первый");
  await chooseFilm(page, FILM_MP4);
  await page.getByRole("button", { name: "Исправить звук" }).click();
  await expect(page.getByText("Звук исправлен")).toBeVisible({
    timeout: FIX_TIMEOUT_MS,
  });
  await playWithSound(page);
  expect(await storedCopies(page)).toEqual([]);
});

test.describe("Firefox", () => {
  test.use({ userAgent: FIREFOX });

  test("звук чиним через Service Worker, на диск не пишем", async ({
    page,
  }) => {
    await page.goto("/");
    await createRoom(page, "Первый");
    await chooseFilm(page);
    await page.getByRole("button", { name: "Исправить звук" }).click();
    await expect(page.getByText("Звук исправлен")).toBeVisible({
      timeout: FIX_TIMEOUT_MS,
    });
    await expect(video(page)).toHaveAttribute("src", /^\/film\/.+\.mp4$/);
    await playWithSound(page);
    expect(await storedCopies(page)).toEqual([]);
  });
});

test.describe("Safari", () => {
  test.use({ userAgent: SAFARI });

  test("MKV браузер не открыл: перекладываем в MP4, звук не трогаем", async ({
    page,
  }) => {
    // Chromium MKV играет. Чтобы не сыграл, подсовываем вместо файла мусор
    await page.addInitScript(() => {
      const original = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (source) =>
        original(source instanceof File ? new Blob(["не видео"]) : source);
    });
    await page.goto("/");
    await createRoom(page, "Первый");
    await page.locator('input[type="file"]').first().setInputFiles(FILM_OPUS);
    await page.getByRole("button", { name: "Подготовить фильм" }).click();
    await expect(page.getByText("Фильм готов")).toBeVisible({
      timeout: FIX_TIMEOUT_MS,
    });
    await expect(video(page)).toHaveAttribute("src", /^\/film\/.+\.mp4$/);
    await playWithSound(page);
    expect(await storedCopies(page)).toEqual([]);
  });
});

test("комнату перемотали, пока фильм готовился: открываем сразу там", async ({
  browser,
}) => {
  const a = await openPage(browser, "/");
  await createRoom(a, "Первый");
  await a.locator('input[type="file"]').first().setInputFiles(FILM_OPUS);
  await a.getByRole("button", { name: "Скопировать ссылку" }).click();
  const invite = await a.evaluate(() => navigator.clipboard.readText());

  // второй — «Safari»: MKV он не открывает
  const b = await (await browser.newContext({ userAgent: SAFARI })).newPage();
  await b.addInitScript(() => {
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (source) =>
      original(source instanceof File ? new Blob(["не видео"]) : source);
  });
  await b.goto(invite);
  await b.getByRole("textbox", { name: "Имя", exact: true }).fill("Второй");
  await b.getByRole("button", { name: "Присоединиться" }).click();
  await b.locator('input[type="file"]').first().setInputFiles(FILM_OPUS);
  const prepare = b.getByRole("button", { name: "Подготовить фильм" });
  await expect(prepare).toBeVisible();

  // комната едет и перематывается без него, исходник он не трогает
  await a.locator(".room-player").hover();
  await a.getByRole("button", { name: "Играть", exact: true }).click();
  await a.locator(".room-view-seek").evaluate((slider: HTMLInputElement) => {
    slider.value = "4";
    slider.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect
    .poll(async () => (await sample(a)).positionMs)
    .toBeGreaterThan(4_000);
  await expect(video(b)).not.toHaveAttribute("src");

  await prepare.click();
  await expect(b.getByText("Фильм готов")).toBeVisible({
    timeout: FIX_TIMEOUT_MS,
  });
  await expect
    .poll(async () => Math.abs(await gapMs(a, b)), { timeout: 10_000 })
    .toBeLessThan(500);
  await expect.poll(async () => (await sample(b)).paused).toBe(false);
});

test("склейка не вышла: копию делаем с согласия и удаляем при выходе", async ({
  page,
}) => {
  // дыра посреди файла, как в недокачанном торренте
  const film = readFileSync(FILM);
  const middle = Math.floor(film.length / 2);
  film.fill(0, middle, middle + 30_000);

  await page.goto("/");
  await createRoom(page, "Первый");
  await chooseFilm(page, {
    name: "дырявый.mkv",
    mimeType: "video/x-matroska",
    buffer: film,
  });
  await page.getByRole("button", { name: "Исправить звук" }).click();
  await expect(panel(page)).toContainText("Без копии исправить не получилось");
  expect(await storedCopies(page)).toEqual([]);

  await page.getByRole("button", { name: "Сделать копию" }).click();
  await expect(page.getByText("Звук исправлен")).toBeVisible({
    timeout: FIX_TIMEOUT_MS,
  });
  expect(await storedCopies(page)).toHaveLength(1);
  await playWithSound(page);

  await page.getByRole("button", { name: "Выйти" }).click();
  await expect.poll(() => storedCopies(page)).toEqual([]);
});

test("копию от закрытой вкладки убирает следующий запуск", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle("fixed-audio", {
      create: true,
    });
    await folder.getFileHandle("брошенная.mp4", { create: true });
  });
  expect(await storedCopies(page)).toEqual(["брошенная.mp4"]);
  await page.reload();
  await expect.poll(() => storedCopies(page)).toEqual([]);
});
