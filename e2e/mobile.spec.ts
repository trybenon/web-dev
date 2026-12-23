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
  const controls = page.locator(".room-view-player-controls");
  await expect(button("Играть")).toBeEnabled();
  await button("Играть").tap();
  await expect(button("Пауза")).toBeVisible();
  const position = () =>
    video.evaluate((el: HTMLVideoElement) => el.currentTime);
  await expect.poll(position).toBeGreaterThan(0);
  const slider = page.getByRole("slider", { name: "Позиция видео" });
  const session = await page.context().newCDPSession(page);
  const initialTrack = await slider.boundingBox();
  if (!initialTrack) throw new Error("Missing timeline");
  await expect(controls).toBeHidden();
  // Тап по скрытой шкале открывает управление без скачка по времени.
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      {
        x: initialTrack.x + initialTrack.width * 0.75,
        y: initialTrack.y + initialTrack.height / 2,
      },
    ],
  });
  await expect(controls).toBeHidden();
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect(controls).toBeVisible();
  expect(await position()).toBeLessThan(25);

  const pause = await button("Пауза").boundingBox();
  if (!pause) throw new Error("Missing pause button");
  await expect(controls).toBeHidden();
  await page.touchscreen.tap(
    pause.x + pause.width / 2,
    pause.y + pause.height / 2,
  );
  await expect(button("Пауза")).toBeVisible();
  await button("Пауза").tap();
  await expect(button("Играть")).toBeVisible();

  const track = await slider.boundingBox();
  if (!track) throw new Error("Missing timeline");
  expect(track.height).toBeGreaterThanOrEqual(44);
  await slider.tap({ position: { x: track.width / 2, y: track.height / 2 } });
  await expect.poll(position).toBeGreaterThan(40);
  // Playwright поддерживает tap, для непрерывного жеста используем Chromium.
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
  const [invite, microphone, changeVideo] = await Promise.all([
    button("Скопировать ссылку").boundingBox(),
    page.locator(".room-voice-microphone").boundingBox(),
    button("Сменить видео").boundingBox(),
  ]);
  if (!invite || !microphone || !changeVideo) {
    throw new Error("Missing room toolbar buttons");
  }
  const leftGap = microphone.x - invite.x - invite.width;
  const rightGap = changeVideo.x - microphone.x - microphone.width;
  expect(leftGap).toBeGreaterThan(0);
  expect(leftGap).toBeCloseTo(rightGap, 0);
  const screen = page.locator(".room-view-screen");
  await expect(screen).toHaveCSS("border-top-style", "solid");
  const notices = screen.locator(".room-player-notices");
  await expect(notices).toContainText("поставил(а) паузу");
  await expect(controls).toBeVisible();
  // Голосовой статус меняет высоту панели, поэтому замеряем всё за один кадр.
  const measureVideoPanel = () =>
    screen.evaluate((screenElement) => {
      function box(element: Element | null) {
        if (!element) throw new Error("Missing video panel element");
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      }

      return {
        panel: box(screenElement),
        frame: box(screenElement.querySelector("video")),
        controls: box(
          screenElement.querySelector(".room-view-player-controls"),
        ),
        notices: box(screenElement.querySelector(".room-player-notices")),
      };
    });
  const {
    panel,
    frame: before,
    controls: overlay,
    notices: noticeBounds,
  } = await measureVideoPanel();
  expect(before.width).toBe(panel.width - 2);
  expect(before.y + before.height / 2).toBeCloseTo(
    panel.y + panel.height / 2,
    0,
  );
  expect(noticeBounds.y).toBeGreaterThanOrEqual(before.y + before.height);
  expect(noticeBounds.y + noticeBounds.height).toBeLessThan(
    panel.y + panel.height,
  );
  expect(overlay).toEqual(before);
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
  const restored = await measureVideoPanel();
  expect(restored.frame.width).toBe(before.width);
  expect(restored.frame.height).toBe(before.height);
  expect(restored.frame.y + restored.frame.height / 2).toBeCloseTo(
    restored.panel.y + restored.panel.height / 2,
    0,
  );

  await button("Открыть чат").tap();
  const chat = page.getByRole("region", { name: "Текстовый чат" });
  const message = chat.getByRole("textbox", { name: "Сообщение" });
  await expect(message).toBeVisible();
  await expect(message).toHaveCSS("min-height", "44px");
  await expect(chat.getByRole("log")).toHaveCSS("scrollbar-width", "thin");
  await expectNoOverflow(page);
  const {
    panel: compactScreen,
    frame: raisedVideo,
    notices: compactNotices,
  } = await measureVideoPanel();
  const chatBox = await chat.boundingBox();
  if (!chatBox) throw new Error("Missing portrait layout");
  expect(compactScreen.height).toBeLessThan(panel.height);
  expect(raisedVideo.y).toBeCloseTo(compactScreen.y + 1, 0);
  expect(raisedVideo.height).toBe(before.height);
  expect(chatBox.y).toBeGreaterThanOrEqual(
    compactScreen.y + compactScreen.height,
  );
  expect(compactNotices.height).toBeGreaterThanOrEqual(56);
  await expect(notices).toContainText("поставил(а) паузу");
  await message.fill("Черновик");
  await chat.getByRole("button", { name: "Закрыть чат" }).tap();
  await expect(chat).toBeHidden();
  await button("Открыть чат").tap();
  await expect(message).toHaveValue("Черновик");
  await chat.getByRole("button", { name: "Закрыть чат" }).tap();
  await expect(chat).toBeHidden();

  await button("Настройки").tap();
  const settings = page.getByRole("complementary", {
    name: "Настройки комнаты",
  });
  await expect(
    settings.getByRole("heading", { name: "Участники" }),
  ).toBeVisible();
  await expectNoOverflow(page);
  const settingsContent = settings.locator(".room-settings-content");
  await expect(settingsContent).toHaveCSS("scrollbar-width", "thin");
  await button("Выключить звук видео").tap();
  await expect(button("Включить звук видео")).toBeVisible();
  expect(
    await settingsContent.evaluate((content) => content.scrollTop),
  ).toBeGreaterThan(0);
  await page.setViewportSize({ width: 640, height: 360 });
  await expect(settings).toBeVisible();
  await expect(video).toHaveCSS("height", "360px");
  const landscapePanel = await settings.boundingBox();
  if (!landscapePanel) throw new Error("Missing landscape panel");
  expect(landscapePanel.x).toBeGreaterThan(320);
  expect(landscapePanel.width).toBeCloseTo(640 * 0.4, 0);
  expect(landscapePanel.y + landscapePanel.height).toBeLessThanOrEqual(360);
  const landscapeScroll = await settingsContent.evaluate((content) => {
    content.scrollTop = content.scrollHeight;
    return content.scrollTop;
  });
  expect(landscapeScroll).toBeGreaterThan(0);
  await button("Закрыть настройки").tap();
  await expect(settings).toBeHidden();
  await expectNoOverflow(page);
  await expect(video).toHaveCSS("height", "360px");
  await video.locator("..").dispatchEvent("pointerleave", {
    pointerType: "mouse",
  });
  await expect(button("Играть")).toBeVisible();
  await expect(button("Сменить видео")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollHeight))
    .toBe(360);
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
  await expect
    .poll(async () =>
      video.evaluate((element) => {
        const overlay = element.parentElement?.querySelector(
          ".room-view-player-controls",
        );
        const frame = element.getBoundingClientRect();
        const overlayFrame = overlay?.getBoundingClientRect();
        return (
          overlayFrame?.y === frame.y && overlayFrame.height === frame.height
        );
      }),
    )
    .toBe(true);
  await expectNoOverflow(page);
  await page.setViewportSize({ width: 1180, height: 820 });
  await video.tap({ position: { x: 45, y: 250 } });
  await button("Настройки").tap();
  await expect(settings).toBeVisible();
  await expectNoOverflow(page);
  await button("Закрыть настройки").tap();
  await expect(settings).toBeHidden();
});

test("keeps the audio fix actions in reach on a small touch screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 553 });
  await page.goto("/");
  await page.getByRole("textbox", { name: "Имя", exact: true }).fill("Звук");
  await page.getByRole("button", { name: "Создать комнату" }).tap();
  await page
    .locator('input[type="file"]')
    .setInputFiles(resolve("e2e/fixtures/silent-ac3.mkv"));

  const audioFix = page.getByRole("region", { name: "Исправление фильма" });
  const fix = audioFix.getByRole("button", { name: "Исправить звук" });
  const dismiss = audioFix.getByRole("button", { name: "Оставить как есть" });
  for (const viewport of [
    { width: 375, height: 553 },
    { width: 360, height: 560 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(fix).toBeInViewport({ ratio: 1 });
    await expect(dismiss).toBeInViewport({ ratio: 1 });
  }

  await page.setViewportSize({ width: 640, height: 360 });
  const rewind = page.getByRole("button", { name: "Назад на 15 секунд" });
  await expect(rewind).toBeEnabled();
  const [panel, rewindButton] = await Promise.all([
    audioFix.boundingBox(),
    rewind.boundingBox(),
  ]);
  if (!panel || !rewindButton) throw new Error("Missing landscape controls");
  expect(panel.x + panel.width).toBeLessThanOrEqual(rewindButton.x);
});
