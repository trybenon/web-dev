/**
 * «Исправить звук» от начала до конца: настоящий MKV со звуком AC-3, который
 * браузер не играет, настоящая переделка в воркере и подмена в комнате.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

const FILM = "e2e/fixtures/silent-ac3.mkv";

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

async function chooseFilm(page: Page): Promise<void> {
  await page.locator('input[type="file"]').first().setInputFiles(FILM);
  await expect(panel(page)).toContainText("русский · Dolby Digital");
}

test("исправленный звук появляется посреди просмотра, комната не встаёт", async ({
  browser,
}) => {
  test.setTimeout(60_000);

  const a = await openPage(browser, "/");
  await a.getByRole("textbox", { name: "Имя", exact: true }).fill("Первый");
  await a.getByRole("button", { name: "Создать комнату" }).click();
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
  await expect(a.getByText("Звук исправлен")).toBeVisible();
  await expect(video(a)).not.toHaveAttribute("src", silentUrl!);
  await expect(panel(a)).toHaveCount(0);

  // звук пошёл, позиция сошлась, второй участник ничего не заметил
  await expect
    .poll(async () => (await sample(a)).audioBytes, { timeout: 10_000 })
    .toBeGreaterThan(0);
  await expect
    .poll(async () => Math.abs(await gapMs(a, b)), { timeout: 10_000 })
    .toBeLessThan(500);
  expect((await sample(a)).paused).toBe(false);
  await expect(video(b)).toHaveAttribute("data-pauses", "0");
  await expect(a.locator(".room-view-source-confirmation")).toHaveCount(0);
  expect(await storedCopies(a)).toHaveLength(1);

  // вышел из комнаты — копия удалена
  await a.getByRole("button", { name: "Выйти" }).click();
  await expect.poll(() => storedCopies(a)).toEqual([]);

  // играющее видео в забытом окне отнимало бы процессор у следующих тестов
  for (const page of [a, b]) await page.context().close();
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
