/**
 * F5 посреди просмотра: человек возвращается на своё место в комнате,
 * с тем же фильмом и уже исправленным звуком.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

const FILM = "e2e/fixtures/silent-ac3.mkv";
const FIREFOX =
  "Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0";

const video = (page: Page) => page.locator(".room-player video");
const positionS = (page: Page) =>
  video(page).evaluate((el: HTMLVideoElement) => el.currentTime);
const names = (page: Page) =>
  page.locator(".participant-list-name-text").allTextContents();

test.afterEach(async ({ browser }) => {
  // страницы прошлого теста продолжали бы играть и грузить процессор
  await Promise.all(browser.contexts().map((context) => context.close()));
});

async function openPage(
  browser: Browser,
  url: string,
  userAgent?: string,
): Promise<Page> {
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
    ...(userAgent ? { userAgent } : {}),
  });
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

async function createRoom(page: Page): Promise<string> {
  await page.getByRole("textbox", { name: "Имя", exact: true }).fill("Первый");
  await page.getByRole("button", { name: "Создать комнату" }).click();
  await page.getByRole("button", { name: "Скопировать ссылку" }).click();
  return page.evaluate(() => navigator.clipboard.readText());
}

async function joinRoom(page: Page): Promise<void> {
  await page.getByRole("textbox", { name: "Имя", exact: true }).fill("Второй");
  await page.getByRole("button", { name: "Присоединиться" }).click();
}

const chooseFilm = (page: Page) =>
  page.locator('input[type="file"]').first().setInputFiles(FILM);

async function play(page: Page): Promise<void> {
  await page.locator(".room-player").hover();
  await page.getByRole("button", { name: "Играть", exact: true }).click();
}

for (const [title, userAgent] of [
  ["Chrome", undefined],
  ["Firefox", FIREFOX],
] as const) {
  test(`${title}: после F5 тот же участник, фильм и звук`, async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const a = await openPage(browser, "/", userAgent);
    const invite = await createRoom(a);
    await chooseFilm(a);
    await a.getByRole("button", { name: "Исправить звук" }).click();
    await expect(a.getByText("Звук исправлен")).toBeVisible({
      timeout: 15_000,
    });

    const b = await openPage(browser, invite, userAgent);
    await joinRoom(b);
    await chooseFilm(b);
    await b.getByRole("button", { name: "Оставить как есть" }).click();
    await b.getByRole("button", { name: "Настройки" }).click();

    await play(a);
    await expect.poll(() => positionS(b)).toBeGreaterThan(1);

    let asked = "";
    a.once("dialog", (dialog) => {
      asked = dialog.type();
      void dialog.accept();
    });
    await a.reload();
    expect(asked).toBe("beforeunload");

    // без формы входа и выбора файла: сразу смотрим дальше
    await expect
      .poll(async () => Math.abs((await positionS(a)) - (await positionS(b))), {
        timeout: 10_000,
      })
      .toBeLessThan(0.5);
    await expect
      .poll(() =>
        video(a).evaluate(
          (el) =>
            (el as unknown as { webkitAudioDecodedByteCount: number })
              .webkitAudioDecodedByteCount,
        ),
      )
      .toBeGreaterThan(0);
    await expect(a.locator(".audio-fix")).toHaveCount(0);
    // для остальных это тот же человек, а не третий участник
    expect(await names(b)).toHaveLength(2);
  });
}

test("вышел сам — F5 обратно не возвращает", async ({ browser }) => {
  const page = await openPage(browser, "/");
  await createRoom(page);
  await page.getByRole("button", { name: "Выйти из комнаты" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Создать комнату" }),
  ).toBeVisible();
});

test("копия вкладки не занимает чужое место", async ({ browser }) => {
  const original = await openPage(browser, "/");
  await createRoom(original);
  await original.getByRole("button", { name: "Настройки" }).click();

  // как «Дублировать вкладку»: sessionStorage копируется вместе с ней
  const [copy] = await Promise.all([
    original.context().waitForEvent("page"),
    original.evaluate(() => void window.open("/")),
  ]);
  await expect(
    copy.getByRole("textbox", { name: "Имя", exact: true }),
  ).toHaveValue("Первый");
  await copy.getByRole("button", { name: "Присоединиться" }).click();

  await expect.poll(() => names(original).then((all) => all.length)).toBe(2);
});

test("браузер не даёт звук без клика — помогает одна кнопка", async ({
  browser,
}) => {
  const a = await openPage(browser, "/");
  const invite = await createRoom(a);
  await a.getByRole("button", { name: "Смотреть демо" }).click();
  const b = await openPage(browser, invite);
  await joinRoom(b);
  await b.getByRole("button", { name: "Смотреть демо" }).click();
  await play(a);
  await expect.poll(() => positionS(b)).toBeGreaterThan(1);

  // headless-браузер разрешает всё, поэтому запрет изображаем
  await b.addInitScript(() => {
    let clicked = false;
    addEventListener("pointerdown", () => (clicked = true), { capture: true });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      return clicked
        ? play.call(this)
        : Promise.reject(new DOMException("Нужен клик", "NotAllowedError"));
    };
  });
  b.once("dialog", (dialog) => void dialog.accept());
  await b.reload();

  const button = b.getByRole("button", { name: "Продолжить просмотр" });
  await button.click();
  await expect(button).toHaveCount(0);
  await expect
    .poll(async () => Math.abs((await positionS(a)) - (await positionS(b))), {
      timeout: 10_000,
    })
    .toBeLessThan(0.5);
});
