// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const scriptUrl = "https://mc.yandex.ru/metrika/tag.js";

beforeEach(() => {
  vi.resetModules();
  delete window.ym;
});

afterEach(() => {
  vi.unstubAllEnvs();
  document
    .querySelectorAll(`script[src="${scriptUrl}"]`)
    .forEach((el) => el.remove());
  delete window.ym;
});

describe("analytics", () => {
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
    const { initAnalytics, track } = await import("./analytics");

    initAnalytics();
    initAnalytics();
    track("room_created");

    expect(
      document.querySelectorAll(`script[src="${scriptUrl}"]`),
    ).toHaveLength(1);
    expect(window.ym?.a).toEqual([
      [123, "init", { webvisor: false }],
      [123, "reachGoal", "room_created"],
    ]);
  });

  it("keeps the application working if the vendor throws", async () => {
    vi.stubEnv("VITE_YM_ID", "123");
    window.ym = vi.fn(() => {
      throw new Error("analytics unavailable");
    });
    const { initAnalytics, track } = await import("./analytics");

    expect(initAnalytics).not.toThrow();
    expect(() => track("room_created")).not.toThrow();
    expect(window.ym).toHaveBeenCalledWith(123, "reachGoal", "room_created");
  });
});
