import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

test("serves and decodes the demo in Chromium", async ({ page, request }) => {
  await page.goto("/");
  const video = page.locator(".room-view video");
  await expect(video).toBeHidden();
  await page
    .getByRole("textbox", { name: "Имя", exact: true })
    .fill("Тест демо");
  await page.getByRole("button", { name: "Создать комнату" }).click();
  await expect(
    page.getByRole("heading", { name: "Выберите видео" }),
  ).toBeVisible();
  await expect(video).toBeHidden();
  await page
    .getByRole("button", { name: "Смотреть демо", exact: true })
    .click();
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("src", "/media/demo.webm");
  const attribution = page.getByLabel("Демонстрационный ролик");
  await expect(attribution).toContainText("Grand Theft Auto VI Launch Trailer");
  await expect(
    attribution.getByRole("link", { name: "Rockstar Games" }),
  ).toHaveAttribute("href", "https://www.rockstargames.com/VI/launch-trailer");

  const response = await request.get("/media/demo.webm");
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toContain("video/webm");

  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) => element.videoWidth),
    )
    .toBe(1920);

  // Комната стартует на паузе, поэтому воспроизведение проверяем отдельно.
  const result = await page.evaluate(async () => {
    const video = document.createElement("video");
    video.src = "/media/demo.webm";
    video.muted = true;
    video.preload = "auto";
    document.body.append(video);
    try {
      const progressed = new Promise<void>((resolve, reject) => {
        video.addEventListener(
          "error",
          () =>
            reject(new Error(video.error?.message ?? "Demo playback failed")),
          { once: true },
        );
        video.addEventListener("timeupdate", () => {
          if (video.currentTime >= 0.25 && video.videoWidth > 0) resolve();
        });
      });
      await Promise.all([video.play(), progressed]);
      return {
        duration: video.duration,
        width: video.videoWidth,
        time: video.currentTime,
      };
    } finally {
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
    }
  });
  expect(result.duration).toBeCloseTo(89, 0);
  expect(result.width).toBe(1920);
  expect(result.time).toBeGreaterThanOrEqual(0.25);
});

test("keeps fullscreen, keyboard seeking and controls after extracting the player", async ({
  page,
}) => {
  // Первый кадр может загрузиться раньше отдельного fetch для отпечатка.
  // Удерживаем его, чтобы этот порядок воспроизводился и на быстром компьютере.
  let releaseFingerprint!: () => void;
  const fingerprintGate = new Promise<void>((resolve) => {
    releaseFingerprint = resolve;
  });
  await page.route("**/media/demo.webm", async (route) => {
    if (route.request().resourceType() === "fetch") await fingerprintGate;
    await route.continue();
  });

  await page.goto("/");
  await page
    .getByRole("textbox", { name: "Имя", exact: true })
    .fill("Проверка управления");
  await page.getByRole("button", { name: "Создать комнату" }).click();
  await page
    .getByRole("button", { name: "Смотреть демо", exact: true })
    .click();

  const player = page.locator(".room-player");
  const video = player.locator("video");
  const controls = player.locator(".room-view-player-controls");
  try {
    await expect
      .poll(() =>
        video.evaluate((element: HTMLVideoElement) => element.readyState),
      )
      .toBeGreaterThanOrEqual(2);
    await player.click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("l");
    expect(
      await video.evaluate((element: HTMLVideoElement) => element.currentTime),
    ).toBe(0);
  } finally {
    releaseFingerprint();
  }
  // Готовность к управлению наступает после сверки и принятия источника сервером.
  // Название источника остаётся видимым после исчезновения «Файл совпал».
  await expect(player.locator(".room-view-source-name")).toContainText(
    "Демо · Grand Theft Auto VI Launch Trailer",
  );
  await player.click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("l");
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) =>
        Math.round(element.currentTime),
      ),
    )
    .toBe(15);
  await page.keyboard.press("j");
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) =>
        Math.round(element.currentTime),
      ),
    )
    .toBe(0);

  const bounds = await video.boundingBox();
  if (!bounds) throw new Error("Video has no layout box");
  await video.dblclick({
    position: { x: bounds.width * 0.8, y: bounds.height * 0.3 },
  });
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) =>
        Math.round(element.currentTime),
      ),
    )
    .toBe(15);
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) =>
        Math.round(element.currentTime),
      ),
    )
    .toBe(0);

  await page.keyboard.press("f");
  await expect
    .poll(() =>
      player.evaluate((element) => document.fullscreenElement === element),
    )
    .toBe(true);
  await page.keyboard.press("f");
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement === null))
    .toBe(true);

  await player.hover();
  await expect(controls).toBeVisible();
  await player
    .getByRole("button", { name: "Войти в полноэкранный режим" })
    .click();
  await expect
    .poll(() =>
      player.evaluate((element) => document.fullscreenElement === element),
    )
    .toBe(true);
  await player
    .getByRole("button", { name: "Свернуть полноэкранный режим" })
    .click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement === null))
    .toBe(true);
  await page.mouse.move(0, 0);
  await expect(controls).toBeHidden();

  await player.hover({ position: { x: 10, y: 10 } });
  await expect(controls).toBeVisible();
  await expect(controls).toBeHidden();
});

test("can replace a local video with demo and restores volume after muting", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "Имя", exact: true })
    .fill("Проверка файла");
  await page.getByRole("button", { name: "Создать комнату" }).click();
  await page
    .locator('input[type="file"]')
    .setInputFiles(resolve("client/public/media/demo.webm"));

  const video = page.locator(".room-player video");
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("src", /^blob:/);
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) => element.videoWidth),
    )
    .toBe(1920);
  await expect(page.getByLabel("Демонстрационный ролик")).toHaveCount(0);

  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  const volume = page.getByRole("slider", { name: "Громкость видео" });
  await volume.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.volume))
    .toBe(0.01);
  await page.getByRole("button", { name: "Выключить звук видео" }).click();
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.volume))
    .toBe(0);
  await page.getByRole("button", { name: "Включить звук видео" }).click();
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.volume))
    .toBe(0.01);

  await page.getByRole("button", { name: "Сменить видео" }).click();
  await expect(video).toBeHidden();
  await expect(page.locator(".room-view-screen")).toHaveCSS(
    "border-top-style",
    "dashed",
  );
  await page
    .getByRole("button", { name: "Смотреть демо", exact: true })
    .click();
  await expect(video).toHaveAttribute("src", "/media/demo.webm");
  await expect(page.getByLabel("Демонстрационный ролик")).toBeVisible();
  await expect(page.locator(".room-view-screen")).toHaveCSS(
    "border-top-style",
    "solid",
  );
});
