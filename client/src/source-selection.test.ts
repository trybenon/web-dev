// @vitest-environment jsdom

import { mount } from "@vue/test-utils";
import { createPinia, disposePinia } from "pinia";
import ElementPlus from "element-plus";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  serverExamples,
  type Fingerprint,
  type SourceOffer,
} from "@watch-together/shared";
import App from "./App.vue";
import RoomPlayer from "./components/RoomPlayer.vue";
import { AudioFixError, fixAudio } from "./media/audio-fix";
import { checkFile } from "./media/check-file";
import {
  hasKeptFilm,
  keepFilmOnReload,
  takeKeptFilm,
} from "./media/film-return";
import { fingerprintFile } from "./media/fingerprint";
import demoFingerprint from "./media/demo-fingerprint.json";
import {
  createPlayerBridge,
  createStubSyncClient,
  createSyncClient,
} from "./sync";

vi.mock("./media/check-file", () => ({
  checkFile: vi.fn().mockResolvedValue({
    info: null,
    prediction: { status: "unknown" },
    probe: "browser-does-not-report",
  }),
}));
vi.mock("./media/audio-fix", async (original) => ({
  ...(await original<typeof import("./media/audio-fix")>()),
  fixAudio: vi.fn(),
}));
vi.mock("./media/film-return", () => ({
  hasKeptFilm: vi.fn(() => false),
  keepFilmOnReload: vi.fn(() => () => {}),
  takeKeptFilm: vi.fn(async () => null),
}));
vi.mock("./media/fingerprint", async (original) => ({
  ...(await original<typeof import("./media/fingerprint")>()),
  fingerprintFile: vi.fn(),
}));
vi.mock("./sync", async (original) => ({
  ...(await original<typeof import("./sync")>()),
  createSyncClient: vi.fn(),
  createPlayerBridge: vi.fn(),
}));

const sharedOffer: SourceOffer = serverExamples.sourceState.payload.source;
const otherFingerprint: Fingerprint = {
  ...sharedOffer.fingerprint,
  sizeBytes: sharedOffer.fingerprint.sizeBytes + 1,
};
const latencyMs = 1;
let pinia: ReturnType<typeof createPinia>;
let app: ReturnType<typeof mount<typeof App>>;
let client: ReturnType<typeof createStubSyncClient>;
let blobIndex: number;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(fingerprintFile)
    .mockReset()
    .mockResolvedValue(sharedOffer.fingerprint);
  pinia = createPinia();
  client = createStubSyncClient({ latencyMs });
  vi.mocked(createSyncClient).mockReturnValue(client);
  vi.mocked(createPlayerBridge).mockReturnValue({
    unlock: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn(),
    setEnabled: vi.fn(),
  });
  blobIndex = 0;
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => `blob:selection-${++blobIndex}`);
      static revokeObjectURL = vi.fn();
    },
  );
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  app?.unmount();
  disposePinia(pinia);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function enterRoom(): Promise<void> {
  app = mount(App, { global: { plugins: [pinia, ElementPlus] } });
  await vi.advanceTimersByTimeAsync(latencyMs);
  await app.get('input[aria-label="Имя"]').setValue("Тест");
  await app.get("form").trigger("submit");
  await vi.advanceTimersByTimeAsync(latencyMs);
}

async function metadata(duration: number): Promise<void> {
  const video = app.get("video");
  Object.defineProperty(video.element, "duration", {
    configurable: true,
    value: duration,
  });
  await video.trigger("loadedmetadata");
  await vi.advanceTimersByTimeAsync(latencyMs * 3);
}

async function chooseFile(name = "film.webm", duration = 60): Promise<File> {
  const file = new File([name], name, { type: "video/webm" });
  const input = app.get('input[type="file"]');
  Object.defineProperty(input.element, "files", { value: [file] });
  await input.trigger("change");
  await metadata(duration);
  return file;
}

async function setSharedSource(
  durationMs: number | null = 60_000,
): Promise<void> {
  client.proposeSource({ ...sharedOffer, durationMs });
  await vi.advanceTimersByTimeAsync(latencyMs);
}

describe("исправление звука", () => {
  const silentFilm: Awaited<ReturnType<typeof checkFile>> = {
    browser: "chrome",
    info: {
      container: "mkv",
      mime: "video/x-matroska",
      videoCodecString: "avc1.640028",
      audio: [
        {
          number: 1,
          codec: "ac3",
          codecString: "ac-3",
          language: "rus",
          channels: 6,
          isDefault: true,
          name: null,
        },
      ],
    },
    prediction: { status: "silent", reason: "unsupported-audio" },
    probe: "no-audio-signal",
  };
  const remove = vi.fn(async () => {});

  beforeEach(() => vi.stubGlobal("AudioEncoder", class {}));

  async function fixSound(): Promise<File> {
    vi.mocked(checkFile).mockResolvedValueOnce(silentFilm);
    vi.mocked(fixAudio).mockResolvedValue({ url: "blob:fixed", remove });
    await enterRoom();
    const film = await chooseFile("film.mkv");
    await app.get(".audio-fix button").trigger("click");
    await vi.advanceTimersByTimeAsync(latencyMs);
    return film;
  }

  it("копия заменяет только адрес видео: для комнаты файл прежний", async () => {
    const propose = vi.spyOn(client, "proposeSource");
    const report = vi.spyOn(client, "reportSourceMatch");
    const film = await fixSound();

    expect(vi.mocked(fixAudio).mock.lastCall?.[0]).toBe(film);
    expect(app.get("video").attributes("src")).toBe("blob:fixed");
    expect(app.find(".audio-fix").exists()).toBe(false);

    // у копии длительность чуть другая — комнате об этом знать незачем
    report.mockClear();
    await metadata(59.98);
    expect(fingerprintFile).toHaveBeenCalledOnce();
    expect(propose).toHaveBeenCalledOnce();
    expect(report).not.toHaveBeenCalled();
    expect(app.get(".room-view-source-name").text()).toBe(
      "Смотрим film.mkv · 1:00",
    );
  });

  it("браузер не открыл MKV: готовим фильм и узнаём его длительность", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue(
      "probably",
    );
    vi.mocked(checkFile).mockResolvedValueOnce({
      ...silentFilm,
      browser: "safari",
      prediction: { status: "unsupported" },
      probe: "playback-failed",
    });
    vi.mocked(fixAudio).mockResolvedValue({ url: "/film/1.mp4", remove });
    await enterRoom();
    await chooseFile("film.mkv", NaN);
    expect(app.get(".room-view-source-name").text()).not.toContain("1:00");

    const button = app.get(".audio-fix button");
    expect(button.text()).toBe("Подготовить фильм");
    await button.trigger("click");
    await vi.advanceTimersByTimeAsync(latencyMs);
    expect(vi.mocked(fixAudio).mock.lastCall?.[1]).toMatchObject({
      trackNumber: 1,
      keepAudio: true,
    });
    expect(app.get("video").attributes("src")).toBe("/film/1.mp4");
    await metadata(60);
    expect(app.get('.room-view-source [role="status"]').text()).toBe(
      "Файл совпал",
    );
  });

  it("Firefox встанет на HEVC в MKV: до подготовки комната нас не ждёт", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue(
      "probably",
    );
    vi.mocked(checkFile).mockResolvedValue({
      ...silentFilm,
      browser: "firefox",
      info: {
        ...silentFilm.info!,
        videoCodecString: "hvc1.2.4.L120.90",
        durationMs: 60_000,
      },
    });
    vi.mocked(fixAudio).mockResolvedValue({ url: "/film/1.mp4", remove });
    const report = vi.spyOn(client, "reportSourceMatch");
    const reported = () => report.mock.lastCall?.[1];
    const press = async (text: string) => {
      const buttons = app.findAll(".audio-fix button");
      await buttons.find((button) => button.text() === text)!.trigger("click");
      await vi.advanceTimersByTimeAsync(latencyMs);
    };
    await enterRoom();
    await chooseFile("film.mkv");
    expect(reported()).toBeNull();
    // исходник не открываем: перемотка комнаты подвесила бы плеер.
    // Длительность для комнаты берём из самого файла
    expect(app.get("video").attributes("src")).toBeUndefined();
    expect(app.find(".room-video-selection").exists()).toBe(false);
    expect(app.get(".room-view-source-name").text()).toContain("1:00");

    // предложение спрятали, но плеер от этого не починился
    await press("Оставить как есть");
    expect(app.find(".audio-fix").exists()).toBe(false);
    expect(app.get("video").attributes("src")).toMatch(/^blob:/);
    expect(reported()).toBeNull();

    await app.get('button[aria-label="Сменить видео"]').trigger("click");
    await chooseFile("film.mkv");
    await press("Подготовить фильм");
    expect(app.get("video").attributes("src")).toBe("/film/1.mp4");
    expect(reported()).toBe(true);
  });

  it("перемотка сломана в самом браузере — предупреждаем до подготовки", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue(
      "probably",
    );
    const check = {
      ...silentFilm,
      browser: "firefox" as const,
      info: { ...silentFilm.info!, videoCodecString: "hvc1.2.4.L120.90" },
      seekBroken: true,
    };
    vi.mocked(checkFile).mockResolvedValueOnce(check);
    const report = vi.spyOn(client, "reportSourceMatch");
    await enterRoom();
    await chooseFile("film.mkv");
    expect(app.get(".audio-fix").text()).toContain("Chrome или Safari");
    expect(app.get(".audio-fix button").text()).toBe("Всё равно подготовить");

    // MP4 со знакомым звуком чинить нечем: остаётся предупреждение
    vi.mocked(checkFile).mockResolvedValueOnce({
      ...check,
      info: { ...check.info, container: "mp4", mime: "video/mp4", audio: [] },
    });
    await app.get('button[aria-label="Сменить видео"]').trigger("click");
    await chooseFile("film.mp4");
    expect(app.find(".audio-fix").exists()).toBe(false);
    expect(app.get(".room-view-source").text()).toContain("Chrome или Safari");
    expect(report.mock.lastCall?.[1]).toBeNull();
  });

  it("склейка не вышла — копию делаем только после согласия", async () => {
    vi.mocked(checkFile).mockResolvedValueOnce(silentFilm);
    vi.mocked(fixAudio)
      .mockReset()
      .mockRejectedValueOnce(new AudioFixError("needs-copy"))
      .mockRejectedValueOnce(new AudioFixError("no-space"))
      .mockResolvedValue({ url: "blob:fixed", remove });
    const methods = () =>
      vi.mocked(fixAudio).mock.calls.map(([, options]) => options.method);
    const press = async () => {
      await app.get(".audio-fix button").trigger("click");
      await vi.advanceTimersByTimeAsync(latencyMs);
    };
    await enterRoom();
    await chooseFile("film.mkv");

    await press();
    expect(methods()).toEqual(["link"]);
    expect(app.get(".audio-fix").text()).toContain("Копия фильма");
    expect(app.get(".audio-fix button").text()).toBe("Сделать копию");

    // место кончилось: «Повторить» снова делает копию, а не склейку
    await press();
    expect(app.get(".audio-fix button").text()).toBe("Повторить");
    await press();
    expect(methods()).toEqual(["link", "copy", "copy"]);
    expect(app.find(".audio-fix").exists()).toBe(false);
  });

  it("после F5 фильм возвращается уже исправленным, без проверки", async () => {
    const file = new File(["film"], "film.mkv");
    const fixed = {
      blobs: {
        head: new Blob(["h"]),
        audio: new Blob(["a"]),
        film: file,
        tail: new Blob([]),
      },
      pieces: [["head", 0, 1] as ["head", number, number]],
    };
    vi.mocked(checkFile).mockClear();
    vi.mocked(hasKeptFilm).mockReturnValueOnce(true);
    vi.mocked(takeKeptFilm).mockResolvedValueOnce({
      kind: "local",
      file,
      fixed,
    });
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36",
    );
    await enterRoom();
    await metadata(60);

    expect(app.get("video").attributes("src")).toMatch(/^blob:/);
    expect(app.find(".audio-fix").exists()).toBe(false);
    expect(checkFile).not.toHaveBeenCalled();
    expect(app.get('.room-view-source [role="status"]').text()).toBe(
      "Файл совпал",
    );
    // закроют снова — отдадим то же самое
    const current = vi.mocked(keepFilmOnReload).mock.lastCall![0];
    expect(current()).toEqual({ kind: "local", file, fixed });

    // браузер переспросит, прежде чем закрыть страницу
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
  });

  it("вышли из комнаты — копия удаляется", async () => {
    await fixSound();
    remove.mockClear();
    client.leaveRoom();
    await vi.advanceTimersByTimeAsync(latencyMs);
    expect(remove).toHaveBeenCalledOnce();
  });
});

describe("file selection and source comparison", () => {
  it("publishes the first file after metadata is ready and reports its match", async () => {
    await enterRoom();
    const propose = vi.spyOn(client, "proposeSource");
    const report = vi.spyOn(client, "reportSourceMatch");
    const file = await chooseFile();
    expect(fingerprintFile).toHaveBeenCalledWith(file);
    expect(propose).toHaveBeenCalledExactlyOnceWith(
      {
        fingerprint: sharedOffer.fingerprint,
        durationMs: 60_000,
        fileName: file.name,
      },
      null,
    );
    expect(report).toHaveBeenCalledWith(1, true);
    const player = app.get(".room-player");
    expect(player.get('.room-view-source [role="status"]').text()).toBe(
      "Файл совпал",
    );
    await vi.advanceTimersByTimeAsync(4000);
    expect(player.find(".room-view-source-match-status").exists()).toBe(false);
    expect(player.get(".room-view-source-name").text()).toBe(
      "Смотрим film.webm · 1:00",
    );
  });

  it("keeps the room source visible once when no local video is selected", async () => {
    await enterRoom();
    await setSharedSource();
    expect(app.findAll(".room-view-source-name")).toHaveLength(1);
    expect(app.get(".room-view-source-name").isVisible()).toBe(true);
    expect(app.get(".room-view-source-name").text()).toContain(
      sharedOffer.fileName,
    );
  });

  it.each([
    [60, 60_000, "Длительность почти совпадает"],
    [63, 60_000, "Длительность не совпадает"],
    [64, 60_000, "Длительность сильно не совпадает"],
    [NaN, 60_000, "Не удалось сравнить длительность"],
    [60, null, "Не удалось сравнить длительность"],
  ])(
    "warns for duration %s against %s without replacing the room source",
    async (duration, sharedDuration, message) => {
      await enterRoom();
      await setSharedSource(sharedDuration);
      vi.mocked(fingerprintFile).mockResolvedValue(otherFingerprint);
      const propose = vi.spyOn(client, "proposeSource");
      const report = vi.spyOn(client, "reportSourceMatch");
      await chooseFile("different.webm", duration);
      expect(app.text()).toContain(message);
      expect(propose).not.toHaveBeenCalled();
      expect(report).toHaveBeenCalledWith(1, false);
      expect(app.getComponent(RoomPlayer).props("synchronizationEnabled")).toBe(
        false,
      );
      await app.get(".room-view-source-confirmation button").trigger("click");
      await app
        .get(".room-view-source-confirmation button:last-child")
        .trigger("click");
      await vi.advanceTimersByTimeAsync(4000);
      const warning = app.get(".room-view-source-notice");
      expect(warning.text()).toBe("!");
      expect(warning.attributes("aria-label")).toContain(message);
      expect(warning.attributes("aria-expanded")).toBe("false");
      await warning.trigger("mouseenter");
      expect(warning.text()).toContain(message);
      await warning.trigger("mouseleave");
      expect(warning.text()).toBe("!");
      await warning.trigger("focus");
      expect(warning.text()).toContain(message);
      await warning.trigger("blur");
      expect(warning.text()).toBe("!");
      expect(app.get(".room-view-source-name").text()).toContain(
        sharedOffer.fileName,
      );
      expect(
        app.get('button[aria-label="Играть"]').attributes("disabled"),
      ).toBeUndefined();
      await app.get('button[aria-label="Настройки"]').trigger("click");
      expect(
        app.get(".participant-list-mismatch").attributes("aria-label"),
      ).toBe("Другой файл");
    },
  );

  it("compares again on a new source revision and publishes only by explicit action", async () => {
    await enterRoom();
    await setSharedSource();
    const report = vi.spyOn(client, "reportSourceMatch");
    await chooseFile();
    expect(report).toHaveBeenLastCalledWith(1, true);
    client.proposeSource({
      ...sharedOffer,
      fingerprint: otherFingerprint,
      durationMs: 60_000,
      fileName: "new-shared.webm",
    });
    await vi.advanceTimersByTimeAsync(latencyMs * 3);
    expect(report).toHaveBeenLastCalledWith(2, false);
    expect(fingerprintFile).toHaveBeenCalledTimes(1);
    expect(
      app.get(".room-view-source-confirmation").attributes("aria-label"),
    ).toBe("Продолжить синхронный просмотр с этим файлом?");
    await app.get(".room-view-source-confirmation button").trigger("click");
    expect(app.find(".room-view-source-confirmation").exists()).toBe(false);
    expect(app.get(".room-player").attributes("inert")).toBeUndefined();
    expect(app.getComponent(RoomPlayer).props("interactionBlocked")).toBe(
      false,
    );
    expect(app.get(".room-view-source-name").text()).toContain(
      "new-shared.webm",
    );
    expect(app.get('.room-view-source [role="status"]').text()).toContain(
      "Длительность почти совпадает",
    );

    const propose = vi.spyOn(client, "proposeSource");
    await app.get('button[aria-label="Сменить видео"]').trigger("click");
    await chooseFile();
    await app.get(".room-view-source-confirmation button").trigger("click");
    await app
      .get(".room-view-source-confirmation")
      .get("button")
      .trigger("click");
    await vi.advanceTimersByTimeAsync(latencyMs * 3);
    expect(propose).toHaveBeenCalledWith(
      expect.objectContaining({ fingerprint: sharedOffer.fingerprint }),
      2,
    );
    expect(report).toHaveBeenLastCalledWith(3, true);
    expect(app.find(".room-view-source-confirmation").exists()).toBe(false);
  });

  it("requires new consent but never offers to replace a remotely changed source", async () => {
    await enterRoom();
    await setSharedSource();
    vi.mocked(fingerprintFile).mockResolvedValue(otherFingerprint);
    await chooseFile("local.webm");
    expect(app.find(".room-view-source-confirmation").exists()).toBe(true);

    const localSrc = app.get("video").attributes("src");
    await setSharedSource();
    expect(
      app.get(".room-view-source-confirmation").attributes("aria-label"),
    ).toBe("Продолжить синхронный просмотр с этим файлом?");
    await app.get(".room-view-source-confirmation button").trigger("click");
    expect(app.find(".room-view-source-confirmation").exists()).toBe(false);
    expect(app.get(".room-player").attributes("inert")).toBeUndefined();
    expect(app.get("video").attributes("src")).toBe(localSrc);
  });

  it("requires consent for a source changed during fingerprinting without offering to replace it", async () => {
    await enterRoom();
    await setSharedSource();
    let finish!: (value: Fingerprint) => void;
    vi.mocked(fingerprintFile).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await chooseFile();
    client.proposeSource({
      ...sharedOffer,
      fingerprint: otherFingerprint,
      fileName: "new-shared.webm",
    });
    await vi.advanceTimersByTimeAsync(latencyMs);
    finish(sharedOffer.fingerprint);
    await vi.advanceTimersByTimeAsync(latencyMs * 3);

    expect(
      app.get(".room-view-source-confirmation").attributes("aria-label"),
    ).toBe("Продолжить синхронный просмотр с этим файлом?");
    await app.get(".room-view-source-confirmation button").trigger("click");
    expect(app.find(".room-view-source-confirmation").exists()).toBe(false);
    expect(app.get(".room-player").attributes("inert")).toBeUndefined();
    expect(app.get(".room-view-source-name").text()).toContain(
      "new-shared.webm",
    );
    expect(client.getState().source.checks).toContainEqual({
      peerId: client.getState().room?.you,
      ok: false,
    });
  });

  it("ignores a fingerprint that finishes after choosing another file", async () => {
    await enterRoom();
    let finishFirst!: (value: Fingerprint) => void;
    vi.mocked(fingerprintFile)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(otherFingerprint);
    const propose = vi.spyOn(client, "proposeSource");
    await chooseFile("first.webm");
    expect(propose).not.toHaveBeenCalled();
    await app.get('button[aria-label="Сменить видео"]').trigger("click");
    await chooseFile("second.webm");
    finishFirst(sharedOffer.fingerprint);
    await vi.advanceTimersByTimeAsync(latencyMs * 3);
    expect(propose).toHaveBeenCalledTimes(1);
    expect(client.getState().source.source?.fingerprint).toEqual(
      otherFingerprint,
    );
  });

  it("ignores old metadata and a pending fingerprint after leaving a room", async () => {
    await enterRoom();
    let finish!: (value: Fingerprint) => void;
    vi.mocked(fingerprintFile).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const propose = vi.spyOn(client, "proposeSource");
    await chooseFile();
    await app.get('button[aria-label="Выйти из комнаты"]').trigger("click");
    await vi.advanceTimersByTimeAsync(latencyMs);
    finish(sharedOffer.fingerprint);
    app
      .getComponent(RoomPlayer)
      .vm.$emit("duration-change", "blob:selection-1", 60_000);
    await vi.advanceTimersByTimeAsync(latencyMs * 3);
    expect(propose).not.toHaveBeenCalled();
    expect(client.getState().source.source).toBeNull();
  });

  it("shows a read error and keeps the selected video available", async () => {
    await enterRoom();
    vi.mocked(fingerprintFile).mockRejectedValueOnce(new Error("Read failed"));
    const propose = vi.spyOn(client, "proposeSource");
    await chooseFile();
    expect(app.text()).toContain("Не удалось проверить файл");
    expect(app.get(".room-player").isVisible()).toBe(true);
    expect(propose).not.toHaveBeenCalled();
  });

  it("uses the generated demo fingerprint without a second video download", async () => {
    await enterRoom();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await app
      .findAll("button")
      .find((button) => button.text() === "Смотреть демо")!
      .trigger("click");
    await metadata(89);
    expect(fetch).not.toHaveBeenCalled();
    expect(fingerprintFile).not.toHaveBeenCalled();
    expect(client.getState().source.source).toMatchObject({
      fingerprint: demoFingerprint,
      durationMs: 89000,
    });
    expect(
      app.get('button[aria-label="Играть"]').attributes("disabled"),
    ).toBeUndefined();
  });
});

it("invalidates a previous positive check when the file is removed", async () => {
  await enterRoom();
  await chooseFile();
  await app.get('button[aria-label="Сменить видео"]').trigger("click");
  await vi.advanceTimersByTimeAsync(3);
  expect(client.getState().source.checks).toEqual([]);
  await app.get('button[aria-label="Настройки"]').trigger("click");
  expect(app.get(".participant-list-source").attributes("aria-label")).toBe(
    "Файл ещё не готов",
  );
});
it("returns to selection when mismatch consent is declined", async () => {
  await enterRoom();
  await setSharedSource();
  vi.mocked(fingerprintFile).mockResolvedValue(otherFingerprint);
  await chooseFile();
  await app
    .get(".room-view-source-confirmation button:last-child")
    .trigger("click");
  expect(app.find(".room-video-selection").exists()).toBe(true);
  expect(app.get("video").attributes("src")).toBeUndefined();
});
it("uses the shared duration for skip commands from a shorter copy", async () => {
  await enterRoom();
  await setSharedSource(120000);
  vi.mocked(fingerprintFile).mockResolvedValue(otherFingerprint);
  await chooseFile("short.webm", 20);
  await app.get(".room-view-source-confirmation button").trigger("click");
  await app
    .get(".room-view-source-confirmation button:last-child")
    .trigger("click");
  client.seek(60000);
  await vi.advanceTimersByTimeAsync(3);
  const seek = vi.spyOn(client, "seek");
  await app.get('button[aria-label="Назад на 15 секунд"]').trigger("click");
  expect(seek).toHaveBeenLastCalledWith(45000);
});

it("advances the shared timeline while a shorter copy waits at its end", async () => {
  await enterRoom();
  await setSharedSource(120000);
  vi.mocked(fingerprintFile).mockResolvedValue(otherFingerprint);
  await chooseFile("short.webm", 20);
  await app.get(".room-view-source-confirmation button").trigger("click");
  await app
    .get(".room-view-source-confirmation button:last-child")
    .trigger("click");
  const video = app.get("video");
  Object.defineProperty(video.element, "ended", {
    value: true,
    configurable: true,
  });
  video.element.currentTime = 20;
  await video.trigger("ended");
  client.seek(60000);
  await vi.advanceTimersByTimeAsync(3);
  const slider = app.get(".room-view-seek");
  expect((slider.element as HTMLInputElement).valueAsNumber).toBe(60);
  await slider.setValue("80");
  await slider.trigger("change");
  await vi.advanceTimersByTimeAsync(3);
  client.play();
  await vi.advanceTimersByTimeAsync(2000);
  expect((slider.element as HTMLInputElement).valueAsNumber).toBeGreaterThan(
    80,
  );
  expect(app.text()).toContain("Выбранное видео закончилось");
});

it("keeps a warning open while hovered and restarts its timer after a new selection", async () => {
  await enterRoom();
  await setSharedSource();
  vi.mocked(fingerprintFile).mockResolvedValue(otherFingerprint);
  await chooseFile();
  const warning = app.get(".room-view-source-notice");
  await warning.trigger("mouseenter");
  await vi.advanceTimersByTimeAsync(3000);
  expect(warning.text()).toContain("Длительность почти совпадает");
  await warning.trigger("mouseleave");
  expect(warning.text()).toBe("!");
  await app.get('button[aria-label="Сменить видео"]').trigger("click");
  await chooseFile("new.webm");
  const replacement = app.get(".room-view-source-notice");
  expect(replacement.text()).toContain("Длительность почти совпадает");
  await vi.advanceTimersByTimeAsync(2990);
  expect(replacement.attributes("aria-expanded")).toBe("true");
  await vi.advanceTimersByTimeAsync(20);
  expect(replacement.text()).toBe("!");
});

it("keeps a hovered warning stationary while the controls timer would expire", async () => {
  await enterRoom();
  await setSharedSource();
  vi.mocked(fingerprintFile).mockResolvedValue(otherFingerprint);
  await chooseFile();
  await app.get(".room-view-source-confirmation button").trigger("click");
  await app
    .get(".room-view-source-confirmation button:last-child")
    .trigger("click");
  await vi.advanceTimersByTimeAsync(3000);
  const player = app.get(".room-player"),
    warning = app.get(".room-view-source-notice");
  await warning.trigger("mouseenter");
  await warning.trigger("pointermove");
  expect(player.classes()).not.toContain("room-player-controls-visible");
  await player.trigger("pointermove");
  await warning.trigger("pointermove");
  await vi.advanceTimersByTimeAsync(1500);
  expect(player.classes()).toContain("room-player-controls-visible");
  expect(warning.attributes("aria-expanded")).toBe("true");
  await warning.trigger("mouseleave");
  await player.trigger("pointermove");
  await vi.advanceTimersByTimeAsync(1100);
  expect(player.classes()).not.toContain("room-player-controls-visible");
  expect(warning.text()).toBe("!");
});

it("disables playback and seeking during fingerprinting and after a read error", async () => {
  await enterRoom();
  let reject!: (reason: Error) => void;
  vi.mocked(fingerprintFile).mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const seek = vi.spyOn(client, "seek"),
    play = vi.spyOn(client, "play");
  await chooseFile();
  const slider = app.get(".room-view-seek");
  for (const name of ["Играть", "Назад на 15 секунд", "Вперёд на 15 секунд"])
    expect(
      app.get(`button[aria-label="${name}"]`).attributes("disabled"),
    ).toBeDefined();
  expect(slider.attributes("disabled")).toBeDefined();
  (slider.element as HTMLInputElement).value = "40";
  // trigger() намеренно пропускает disabled-элементы: отправляем события напрямую,
  // чтобы дополнительно проверить защиту обработчиков от программного вызова.
  slider.element.dispatchEvent(new Event("input", { bubbles: true }));
  slider.element.dispatchEvent(new Event("change", { bubbles: true }));
  await vi.advanceTimersByTimeAsync(0);
  expect(seek).not.toHaveBeenCalled();
  expect(play).not.toHaveBeenCalled();
  expect((slider.element as HTMLInputElement).valueAsNumber).toBe(0);
  reject(new Error("Read failed"));
  await vi.advanceTimersByTimeAsync(3);
  expect(slider.attributes("disabled")).toBeDefined();
  expect(
    app.get('button[aria-label="Играть"]').attributes("disabled"),
  ).toBeDefined();
  expect(
    app
      .get('button[aria-label="Войти в полноэкранный режим"]')
      .attributes("disabled"),
  ).toBeUndefined();
});

it("clears preview, pending seek and dragging when synchronization is revoked", async () => {
  await enterRoom();
  await chooseFile();
  const slider = app.get(".room-view-seek"),
    video = app.get("video");
  (slider.element as HTMLInputElement).value = "25";
  await slider.trigger("change");
  expect((slider.element as HTMLInputElement).valueAsNumber).toBe(25);
  client.proposeSource({ ...sharedOffer, fingerprint: otherFingerprint });
  await vi.advanceTimersByTimeAsync(3);
  expect(slider.attributes("disabled")).toBeDefined();
  expect((slider.element as HTMLInputElement).valueAsNumber).toBe(0);
  const seek = vi.spyOn(client, "seek");
  await app.get(".room-view-source-confirmation button").trigger("click");
  expect(slider.attributes("disabled")).toBeUndefined();
  (slider.element as HTMLInputElement).value = "30";
  await slider.trigger("input");
  expect((slider.element as HTMLInputElement).valueAsNumber).toBe(30);
  client.proposeSource({ ...sharedOffer, fingerprint: otherFingerprint });
  await vi.advanceTimersByTimeAsync(3);
  video.element.currentTime = 5;
  await video.trigger("timeupdate");
  expect((slider.element as HTMLInputElement).valueAsNumber).toBe(5);
  expect(seek).not.toHaveBeenCalled();
});
