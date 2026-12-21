/**
 * «Подождать входящего»: двое смотрят, третий входит с медленной загрузкой.
 * Три отдельных браузера против настоящего сервера и собранного клиента.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

/** Сервер ждёт отставших не дольше (barrierTimeoutMs в server/src/room.ts). */
const BARRIER_TIMEOUT_MS = 10_000;

const video = (page: Page) => page.locator(".room-player video");

/** Позиция видео и момент замера по общим для всех окон часам, мс. */
function sample(page: Page) {
  return video(page).evaluate((el: HTMLVideoElement) => ({
    at: performance.timeOrigin + performance.now(),
    positionMs: el.currentTime * 1000,
    paused: el.paused,
  }));
}

/** Насколько b отстаёт от a: позиция a пересчитана на момент замера b. */
async function gapMs(a: Page, b: Page): Promise<number> {
  const first = await sample(a);
  const second = await sample(b);
  return first.positionMs + (second.at - first.at) - second.positionMs;
}

/** Считать паузы плеера: по ним видно, вставала ли комната. */
function countPauses(page: Page): Promise<void> {
  return video(page).evaluate((el: HTMLVideoElement) => {
    let pauses = 0;
    el.dataset.pauses = "0";
    el.addEventListener("pause", () => {
      el.dataset.pauses = String(++pauses);
    });
  });
}

/** Отдельный браузер со своими cookie и хранилищем — как другой человек. */
async function openPage(browser: Browser, url: string): Promise<Page> {
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

async function join(page: Page, name: string): Promise<void> {
  await page.getByRole("textbox", { name: "Имя", exact: true }).fill(name);
  await page.getByRole("button", { name: "Присоединиться" }).click();
}

async function chooseDemo(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: "Смотреть демо", exact: true })
    .click();
}

test("«Подождать»: без нажатия комната смотрит дальше, с ним — ждёт новичка", async ({
  browser,
}) => {
  test.setTimeout(60_000);

  // первый создаёт комнату, второй входит по ссылке; у обоих одно видео
  const a = await openPage(browser, "/");
  await a.getByRole("textbox", { name: "Имя", exact: true }).fill("Первый");
  await a.getByRole("button", { name: "Создать комнату" }).click();
  await chooseDemo(a);
  const matched = '.room-view-source [role="status"]';
  await expect(a.locator(matched)).toHaveText("Файл совпал");
  await a.getByRole("button", { name: "Скопировать ссылку" }).click();
  const invite = await a.evaluate(() => navigator.clipboard.readText());

  const b = await openPage(browser, invite);
  await join(b, "Второй");
  await chooseDemo(b);
  await expect(b.locator(matched)).toHaveText("Файл совпал");

  await a.locator(".room-player").hover();
  await a.getByRole("button", { name: "Играть", exact: true }).click();
  for (const page of [a, b]) {
    await expect
      .poll(async () => (await sample(page)).positionMs, { timeout: 15_000 })
      .toBeGreaterThan(500);
  }

  // третий выбирает то же видео, но сеть не отдаёт ему ни байта:
  // метаданных нет, значит и файл с общим он ещё не сверил
  const c = await openPage(browser, invite);
  let startLoading = () => {};
  const loadingAllowed = new Promise<void>((resolve) => {
    startLoading = resolve;
  });
  await c.route("**/media/demo.webm", async (route) => {
    await loadingAllowed;
    await route.continue();
  });
  await join(c, "Третий");
  await chooseDemo(c);

  // у смотрящих появилась кнопка
  for (const page of [a, b]) {
    await expect(page.locator(".sync-actions")).toContainText(
      "Отстаёт: Третий",
    );
  }
  await expect(c.locator(matched)).toHaveText("Получаем длительность видео…");

  // не нажимаем — оба смотрят дальше, комната никого не ждёт
  for (const page of [a, b]) await countPauses(page);
  const before = await sample(a);
  for (const page of [a, b]) {
    await expect
      .poll(async () => (await sample(page)).positionMs, { timeout: 15_000 })
      .toBeGreaterThan(before.positionMs + 2_000);
    await expect(video(page)).toHaveAttribute("data-pauses", "0");
  }

  // нажали — оба встали и ждут именно третьего
  await a.getByRole("button", { name: "Подождать", exact: true }).click();
  const clickedAt = Date.now();
  for (const page of [a, b]) {
    await expect.poll(async () => (await sample(page)).paused).toBe(true);
    await expect(page.locator(".room-view-playback-notice")).toContainText(
      "Третий",
    );
  }
  const waiting = await sample(a);
  await a.waitForTimeout(1_000);
  expect(await sample(a)).toMatchObject({
    paused: true,
    positionMs: waiting.positionMs,
  });

  // сеть ожила: третий догрузился, и все трое продолжают с одного места
  startLoading();
  for (const page of [a, b, c]) {
    await expect
      .poll(async () => (await sample(page)).paused, { timeout: 8_000 })
      .toBe(false);
  }
  // старт дала готовность третьего, а не истёкший срок ожидания
  expect(Date.now() - clickedAt).toBeLessThan(BARRIER_TIMEOUT_MS);
  await expect
    .poll(async () => (await sample(c)).positionMs)
    .toBeGreaterThan(waiting.positionMs + 500);
  await expect
    .poll(async () => Math.abs(await gapMs(a, c)), { timeout: 10_000 })
    .toBeLessThan(500);
  await expect(a.locator(".sync-actions")).toHaveCount(0);

  // играющее видео в забытом окне отнимало бы процессор у следующих тестов
  for (const page of [a, b, c]) await page.context().close();
});
