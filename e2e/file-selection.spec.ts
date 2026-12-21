import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

const red = resolve("e2e/fixtures/red.webm");
const blue = resolve("e2e/fixtures/blue.webm");

test("compares local copies, changes the shared source explicitly and stops at the end", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByRole("textbox", { name: "Имя", exact: true }).fill("Первый");
  await page.getByRole("button", { name: "Создать комнату" }).click();
  await page.locator('input[type="file"]').setInputFiles(red);
  const firstStatus = page.locator('.room-view-source [role="status"]');
  await expect(firstStatus).toHaveText("Файл совпал");
  const noticeBounds = await page
    .locator(".room-player .room-view-source")
    .boundingBox();
  const playerBounds = await page.locator(".room-player").boundingBox();
  if (!noticeBounds || !playerBounds)
    throw new Error("Missing source notice layout");
  expect(noticeBounds.x).toBeCloseTo(playerBounds.x + 12, 0);
  expect(noticeBounds.x + noticeBounds.width).toBeLessThan(
    playerBounds.x + playerBounds.width / 2,
  );
  await expect(page.locator(".room-player .room-view-source-name")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0.8)",
  );
  await page.getByRole("button", { name: "Скопировать ссылку" }).click();
  const invite = await page.evaluate(() => navigator.clipboard.readText());

  const second = await context.newPage();
  await second.goto(invite);
  await second
    .getByRole("textbox", { name: "Имя", exact: true })
    .fill("Второй");
  await second.getByRole("button", { name: "Присоединиться" }).click();
  await expect(second.locator(".room-view-source-name")).toContainText(
    "red.webm",
  );
  await second.locator('input[type="file"]').setInputFiles(blue);
  const secondStatus = second.locator('.room-view-source [role="status"]');
  const confirmation = second.getByRole("group", {
    name: "Сделать общим для комнаты?",
  });
  const video = second.locator(".room-player video");
  await expect(secondStatus).toContainText("Длительность почти совпадает");
  const consent = second.getByRole("group", {
    name: "Продолжить синхронный просмотр с этим файлом?",
  });
  await expect(consent).toBeVisible();
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.paused))
    .toBe(true);
  await consent.getByRole("button", { name: "Да", exact: true }).click();
  await expect(confirmation).toBeVisible();
  const screenBounds = await second.locator(".room-view-screen").boundingBox();
  const promptBounds = await confirmation.boundingBox();
  const textBounds = await confirmation.locator("p").boundingBox();
  const actionsBounds = await confirmation
    .locator(".room-view-source-confirmation-actions")
    .boundingBox();
  if (!screenBounds || !promptBounds || !textBounds || !actionsBounds) {
    throw new Error("Missing confirmation layout");
  }
  expect(promptBounds.y).toBeGreaterThan(screenBounds.y);
  expect(promptBounds.y + promptBounds.height).toBeLessThan(
    screenBounds.y + screenBounds.height,
  );
  expect(actionsBounds.y).toBeGreaterThan(textBounds.y + textBounds.height);
  await expect(second.locator(".room-view-player-controls")).toHaveAttribute(
    "inert",
    "",
  );
  const localSrc = await video.getAttribute("src");
  if (!localSrc) throw new Error("Expected the selected video");
  await confirmation.getByRole("button", { name: "Нет", exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("src", localSrc);
  await expect(page.locator(".room-view-source-name")).toContainText(
    "red.webm",
  );
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  const secondPeer = page
    .locator(".participant-list-row")
    .filter({ hasText: "Второй" });
  await expect(
    secondPeer.locator(".participant-list-mismatch"),
  ).toHaveAttribute("aria-label", "Другой файл");

  await second.getByRole("button", { name: "Сменить видео" }).click();
  await second.locator('input[type="file"]').setInputFiles(red);
  await expect(secondStatus).toHaveText("Файл совпал");
  await expect(confirmation).toHaveCount(0);
  await expect(secondPeer.locator(".participant-list-source")).toHaveAttribute(
    "aria-label",
    "Файл совпал",
  );

  await second.getByRole("button", { name: "Сменить видео" }).click();
  await second.locator('input[type="file"]').setInputFiles(blue);
  await expect(secondStatus).toContainText("Длительность почти совпадает");
  // Keep the other participant in fullscreen during a remote source change.
  await page.bringToFront();
  await page.locator(".room-player").click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("f");
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.fullscreenElement?.classList.contains("room-player"),
      ),
    )
    .toBe(true);
  await consent.getByRole("button", { name: "Да", exact: true }).click();
  await confirmation.getByRole("button", { name: "Да", exact: true }).click();
  await expect(secondStatus).toHaveText("Файл совпал");
  await expect(confirmation).toHaveCount(0);
  await expect(page.locator(".room-view-source-name")).toContainText(
    "blue.webm",
  );
  await expect(firstStatus).toContainText("Длительность почти совпадает");
  const remoteConsent = page.getByRole("group", {
    name: "Продолжить синхронный просмотр с этим файлом?",
  });
  await expect(remoteConsent).toBeVisible();
  expect(
    await remoteConsent.evaluate((el) =>
      document.fullscreenElement?.contains(el),
    ),
  ).toBe(true);
  await remoteConsent.getByRole("button", { name: "Да", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("group", { name: "Сделать общим для комнаты?" }),
  ).toHaveCount(0);
  await expect(page.locator(".room-player")).not.toHaveAttribute("inert", "");

  await second.locator(".room-player").hover();
  const playButton = second.locator('button[aria-label="Играть"]');
  const playIcon = await playButton.locator("img").getAttribute("src");
  if (!playIcon) throw new Error("Missing play icon");
  await playButton.click();
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.paused))
    .toBe(false);
  const pauseButton = second.locator('button[aria-label="Пауза"]');
  await expect(pauseButton.locator("img")).toHaveCount(1);
  await expect(pauseButton.locator("img")).not.toHaveAttribute("src", playIcon);
  const timeline = second.locator(".room-view-seek");
  await expect
    .poll(() =>
      timeline.evaluate((element: HTMLInputElement) => element.valueAsNumber),
    )
    .toBeGreaterThan(0);
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) => element.currentTime),
    )
    .toBeGreaterThanOrEqual(1.9);
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.paused))
    .toBe(true);
  await expect(playButton.locator("img")).toHaveAttribute("src", playIcon);
  await expect(secondStatus).toHaveCount(0);
  await expect(second.locator(".room-view-source-name")).toContainText(
    "blue.webm",
  );
  await expect(page.locator(".room-view-source-notice")).toHaveAttribute(
    "aria-label",
    /Длительность почти совпадает/,
  );
});

async function pairWithDifferentDurations(
  page: import("@playwright/test").Page,
  context: import("@playwright/test").BrowserContext,
  common: string,
  local: string,
) {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByRole("textbox", { name: "Имя", exact: true }).fill("Общий");
  await page.getByRole("button", { name: "Создать комнату" }).click();
  await page.locator('input[type="file"]').setInputFiles(common);
  await expect(page.locator('.room-view-source [role="status"]')).toHaveText(
    "Файл совпал",
  );
  await page.getByRole("button", { name: "Скопировать ссылку" }).click();
  const invite = await page.evaluate(() => navigator.clipboard.readText());
  const second = await context.newPage();
  await second.goto(invite);
  await second.getByRole("textbox", { name: "Имя", exact: true }).fill("Копия");
  await second.getByRole("button", { name: "Присоединиться" }).click();
  await second.locator('input[type="file"]').setInputFiles(local);
  const consent = second.getByRole("group", {
    name: "Продолжить синхронный просмотр с этим файлом?",
  });
  await expect(consent.locator("p").first()).toHaveCSS(
    "color",
    "rgb(190, 46, 46)",
  );
  await consent.getByRole("button", { name: "Да", exact: true }).click();
  await second
    .getByRole("group", { name: "Сделать общим для комнаты?" })
    .getByRole("button", { name: "Нет", exact: true })
    .click();
  await page.locator(".room-player").hover();
  await page.getByRole("button", { name: "Играть", exact: true }).click();
  return second;
}

test("a shorter copy waits at its end and follows a room rewind", async ({
  page,
  context,
}) => {
  const second = await pairWithDifferentDurations(
    page,
    context,
    resolve("e2e/fixtures/long.webm"),
    red,
  );
  const short = second.locator("video"),
    main = page.locator("video");
  await expect
    .poll(() => short.evaluate((el: HTMLVideoElement) => el.ended))
    .toBe(true);
  await expect(second.locator(".room-view-playback-notice")).toContainText(
    "Выбранное видео закончилось",
  );
  await expect
    .poll(() => main.evaluate((el: HTMLVideoElement) => el.paused))
    .toBe(false);
  await page.locator(".room-player").hover();
  await page.getByRole("button", { name: "Пауза", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Играть", exact: true }),
  ).toHaveCount(1);
  await page.locator(".room-view-seek").evaluate((el: HTMLInputElement) => {
    el.value = "0";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect
    .poll(() => short.evaluate((el: HTMLVideoElement) => el.currentTime))
    .toBeLessThan(0.2);
  await expect(second.locator(".room-view-playback-notice")).not.toContainText(
    "Выбранное видео закончилось",
  );
  await page.locator(".room-player").hover();
  await page.getByRole("button", { name: "Играть", exact: true }).click();
  await expect
    .poll(() => short.evaluate((el: HTMLVideoElement) => el.paused))
    .toBe(false);
});

test("the common end pauses a longer copy and play restarts the room", async ({
  page,
  context,
}) => {
  const second = await pairWithDifferentDurations(
    page,
    context,
    red,
    resolve("e2e/fixtures/long.webm"),
  );
  const longer = second.locator("video");
  await expect(page.locator(".room-view-playback-notice")).toContainText(
    "Видео комнаты закончилось",
  );
  await expect(second.locator(".room-view-playback-notice")).toContainText(
    "Видео комнаты закончилось",
  );
  await expect
    .poll(() => longer.evaluate((el: HTMLVideoElement) => el.paused))
    .toBe(true);
  expect(
    await longer.evaluate((el: HTMLVideoElement) => el.currentTime),
  ).toBeLessThan(3);
  const player = second.locator(".room-player");
  const endNotice = second.locator(".room-view-ended-notice");
  await second.mouse.move(1, 1);
  const bounds = await player.boundingBox();
  if (!bounds) throw new Error("Missing player bounds");
  await expect
    .poll(async () => {
      const notice = await endNotice.boundingBox();
      return notice
        ? Math.abs(notice.x + notice.width / 2 - bounds.x - bounds.width / 2)
        : Infinity;
    })
    .toBeLessThan(1);
  await expect
    .poll(async () => {
      const notice = await endNotice.boundingBox();
      return notice
        ? Math.abs(notice.y + notice.height / 2 - bounds.y - bounds.height / 2)
        : Infinity;
    })
    .toBeLessThan(1);
  await player.hover();
  await expect
    .poll(async () => {
      const notice = await endNotice.boundingBox();
      const button = await player
        .locator(".room-view-player-button")
        .nth(1)
        .boundingBox();
      return notice && button ? button.y - notice.y - notice.height : -Infinity;
    })
    .toBeGreaterThan(10);
  const warning = second.locator(".room-view-source-notice");
  await second.mouse.move(1, 1);
  await expect(warning).toHaveText("!");
  await expect(warning).toHaveCSS("color", "rgb(190, 46, 46)");
  await warning.hover();
  await expect(warning).toContainText("Длительность сильно не совпадает");
  await second.mouse.move(1, 1);
  await expect(warning).toHaveText("!");
  await page.locator(".room-player").hover();
  await page.getByRole("button", { name: "Играть", exact: true }).click();
  await expect
    .poll(() => longer.evaluate((el: HTMLVideoElement) => el.paused))
    .toBe(false);
  await expect(
    second
      .locator(".room-view-playback-notice")
      .filter({ hasText: "Видео комнаты закончилось" }),
  ).toHaveCount(0);
});
