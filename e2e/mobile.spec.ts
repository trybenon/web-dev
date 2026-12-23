import { devices, expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

test.use({ ...devices["Pixel 7"] });

async function expectNoOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    )
    .toBeLessThanOrEqual(0);
}

test("touch playback, rotation, settings and local file selection", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "Имя", exact: true })
    .fill("Мобильный тест");
  await button("Создать комнату").tap();
  await expect(button("Выбрать файл")).toBeVisible();
  await expectNoOverflow(page);
  await button("Смотреть демо").tap();
  const video = page.locator(".room-player video");
  await expect(button("Играть")).toBeEnabled();
  await button("Играть").tap();
  const position = () =>
    video.evaluate((el: HTMLVideoElement) => el.currentTime);
  await expect.poll(position).toBeGreaterThan(0);
  await button("Пауза").tap();
  await expect(button("Играть")).toBeVisible();

  const slider = page.getByRole("slider", { name: "Позиция видео" });
  const track = await slider.boundingBox();
  if (!track) throw new Error("Missing timeline");
  expect(track.height).toBeGreaterThanOrEqual(44);
  await slider.tap({ position: { x: track.width / 2, y: track.height / 2 } });
  await expect.poll(position).toBeGreaterThan(40);
  // Playwright поддерживает tap, для непрерывного жеста используем Chromium.
  const session = await page.context().newCDPSession(page);
  const y = track.y + track.height / 2;
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: track.x + track.width / 2, y }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: track.x + track.width / 4, y }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await session.detach();
  await expect.poll(position).toBeLessThan(30);
  await expect.poll(position).toBeGreaterThan(15);
  await page.setViewportSize({ width: 360, height: 640 });
  await expectNoOverflow(page);
  const screen = page.locator(".room-view-screen");
  await expect(screen).toHaveCSS("border-top-style", "solid");
  const panel = await screen.boundingBox();
  const before = await video.boundingBox();
  if (!panel || !before) throw new Error("Missing video panel");
  expect(before.width).toBe(panel.width - 2);
  expect(before.y + before.height / 2).toBeCloseTo(
    panel.y + panel.height / 2,
    0,
  );
  expect(before.y + before.height / 2).toBeGreaterThan(250);
  const notices = screen.locator(".room-player-notices");
  await expect(notices).toContainText("поставил(а) паузу");
  const noticeBounds = await notices.boundingBox();
  if (!noticeBounds) throw new Error("Missing video notices");
  expect(noticeBounds.y).toBeGreaterThanOrEqual(before.y + before.height);
  expect(noticeBounds.y + noticeBounds.height).toBeLessThan(
    panel.y + panel.height,
  );
  const controls = page.locator(".room-view-player-controls");
  await expect(controls).toBeVisible();
  expect(await controls.boundingBox()).toEqual(before);
  const play = await button("Играть").boundingBox();
  const timeline = await slider.boundingBox();
  if (!play || !timeline) throw new Error("Missing playback controls");
  expect(play.y + play.height).toBeLessThanOrEqual(timeline.y);

  // На iPhone браузер может не поддерживать полноэкранный режим контейнера.
  await page.evaluate(() => {
    Object.defineProperty(document, "fullscreenEnabled", { value: false });
  });
  await button("Войти в полноэкранный режим").tap();
  await expect(video).toHaveCSS("width", "360px");
  await expect(video).toHaveCSS("height", "640px");
  await expect(button("Играть")).toBeEnabled();
  await button("Свернуть полноэкранный режим").tap();
  expect(await video.boundingBox()).toEqual(before);

  await button("Открыть чат").tap();
  const chat = page.getByRole("dialog", { name: "Текстовый чат" });
  const message = chat.getByRole("textbox", { name: "Сообщение" });
  await expect(message).toBeVisible();
  await expect(message).toHaveCSS("min-height", "44px");
  await expectNoOverflow(page);
  expect(await video.boundingBox()).toEqual(before);
  await message.fill("Черновик");
  await chat.getByRole("button", { name: "Закрыть чат" }).tap();
  await expect(chat).toBeHidden();
  await button("Открыть чат").tap();
  await expect(message).toHaveValue("Черновик");
  await chat.getByRole("button", { name: "Закрыть чат" }).tap();
  await expect(chat).toBeHidden();

  await button("Настройки").tap();
  const drawer = page.getByRole("dialog", { name: "Настройки комнаты" });
  await expect(
    drawer.getByRole("heading", { name: "Участники" }),
  ).toBeVisible();
  await expectNoOverflow(page);
  expect(await video.boundingBox()).toEqual(before);
  await button("Выключить звук видео").tap();
  await expect(button("Включить звук видео")).toBeVisible();
  await page.setViewportSize({ width: 640, height: 360 });
  await expect(drawer).toBeVisible();
  await button("Закрыть настройки").tap();
  await expect(drawer).toBeHidden();
  await expectNoOverflow(page);
  await expect(video).toHaveCSS("height", "360px");
  await expect(button("Сменить видео")).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollHeight))
    .toBe(360);
  await video.tap({ position: { x: 60, y: 150 } });
  await expect(button("Сменить видео")).toBeVisible();
  await button("Сменить видео").tap();
  const choosing = page.waitForEvent("filechooser");
  await button("Выбрать файл").tap();
  await (await choosing).setFiles(resolve("client/public/media/demo.webm"));
  await expect(video).toHaveAttribute("src", /^blob:/);
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth))
    .toBeGreaterThan(0);
  await expectNoOverflow(page);
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(video).toHaveCSS("width", "742px");
  expect(await controls.boundingBox()).toEqual(await video.boundingBox());
  await expectNoOverflow(page);
  await page.setViewportSize({ width: 1180, height: 820 });
  await video.tap({ position: { x: 45, y: 250 } });
  await button("Настройки").tap();
  await expect(drawer).toBeVisible();
  await expectNoOverflow(page);
  await button("Закрыть настройки").tap();
  await expect(drawer).toBeHidden();
});
