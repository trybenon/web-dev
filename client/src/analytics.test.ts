// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const scriptUrl = "https://mc.yandex.ru/metrika/tag.js";

beforeEach(() => {
  const storage = new Map<string, string>();

  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
  });

  vi.resetModules();
  delete window.ym;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  document
    .querySelectorAll(`script[src="${scriptUrl}"]`)
    .forEach((el) => el.remove());
  delete window.ym;
});

describe("analytics", () => {
  it("does not start while an invitation is visible to the tag", async () => {
    vi.stubEnv("VITE_YM_ID", "123");
    window.history.replaceState(null, "", "/?room=invite-canary");
    const { captureRoomInvitation, readRoomInvitation } =
      await import("./room-invite");
    const { initAnalytics, setAnalyticsConsent, track } =
      await import("./analytics");
    try {
      setAnalyticsConsent("accepted");
      expect(window.ym).toBeUndefined();
      expect(track("room_created")).toBe(false);

      captureRoomInvitation();
      expect(window.location.search).toBe("");
      expect(readRoomInvitation()).toBe("invite-canary");
      initAnalytics();
      expect(track("room_created")).toBe(true);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("does not load or send before consent or after rejection", async () => {
    vi.stubEnv("VITE_YM_ID", "123");
    const { initAnalytics, setAnalyticsConsent, track } =
      await import("./analytics");

    const ym = vi.fn();
    window.ym = ym;

    initAnalytics();
    track("room_created");
    expect(ym).not.toHaveBeenCalled();

    setAnalyticsConsent("rejected");
    initAnalytics();
    track("room_created");
    expect(ym).not.toHaveBeenCalled();
    expect(
      window.localStorage.getItem("watch-together:analytics-consent"),
    ).toBe("rejected");
  });

  it.each(["", "abc"])("does not load or send with ID %j", async (id) => {
    vi.stubEnv("VITE_YM_ID", id);
    const { initAnalytics, track } = await import("./analytics");

    initAnalytics();
    expect(document.querySelector(`script[src="${scriptUrl}"]`)).toBeNull();

    window.ym = vi.fn(() => undefined);
    track("room_created");
    expect(window.ym).not.toHaveBeenCalled();
  });

  it("initializes once and queues goals before the tag loads", async () => {
    vi.stubEnv("VITE_YM_ID", "123");
    window.localStorage.setItem("watch-together:analytics-consent", "accepted");
    const { initAnalytics, track } = await import("./analytics");

    initAnalytics();
    initAnalytics();
    track("room_created");

    expect(
      document.querySelectorAll(`script[src="${scriptUrl}"]`),
    ).toHaveLength(1);
    expect(window.ym?.a).toEqual([
      [123, "init", { webvisor: false, defer: true }],
      [123, "reachGoal", "room_created"],
    ]);
  });

  it("keeps the application working if the vendor throws", async () => {
    vi.stubEnv("VITE_YM_ID", "123");
    window.localStorage.setItem("watch-together:analytics-consent", "accepted");
    window.ym = vi.fn((...args: Parameters<NonNullable<Window["ym"]>>) => {
      if (args[1] === "reachGoal") throw new Error("analytics unavailable");
    });
    const { initAnalytics, track } = await import("./analytics");

    expect(initAnalytics).not.toThrow();
    expect(track("room_created")).toBe(false);
    expect(window.ym).toHaveBeenCalledWith(123, "reachGoal", "room_created");
  });
});
