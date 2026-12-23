// @vitest-environment jsdom

import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import type { AudioFixState } from "../media/useAudioFix";
import type { AudioTrackInfo } from "../media/verdict";
import AudioFixPanel from "./AudioFixPanel.vue";

const track = (
  number: number,
  language: string,
  name: string | null = null,
): AudioTrackInfo => ({
  number,
  codec: "ac3",
  codecString: "ac-3",
  language,
  channels: 6,
  isDefault: number === 1,
  name,
});

function render(
  state: AudioFixState = { status: "idle" },
  tracks = [track(2, "rus", "Дубляж")],
  copyBytes: number | null = null,
) {
  return mount(AudioFixPanel, { props: { state, tracks, copyBytes } });
}

describe("AudioFixPanel", () => {
  it("называет дорожку и по кнопке просит исправить; места не нужно", async () => {
    const panel = render();
    expect(panel.text()).toContain("русский · Дубляж · Dolby Digital");
    expect(panel.text()).not.toContain("ГБ");
    expect(panel.find("select").exists()).toBe(false);
    expect(panel.get("button").text()).toBe("Исправить звук");
    await panel.get("button").trigger("click");
    expect(panel.emitted("start")).toEqual([[2]]);
  });

  it.each<[string, AudioFixState]>([
    ["копию отменили", { status: "idle" }],
    ["без копии не вышло", { status: "needs-copy", message: "Не вышло." }],
  ])("%s — размер виден до кнопки «Сделать копию»", async (_, state) => {
    const panel = render(state, undefined, 2_640_000_000);
    expect(panel.text()).toContain("около 2,6 ГБ");
    expect(panel.get("button").text()).toBe("Сделать копию");
    await panel.get("button").trigger("click");
    expect(panel.emitted("start")).toEqual([[2]]);
  });

  it("дорожек несколько — можно выбрать; странный язык не ломает список", async () => {
    const panel = render({ status: "idle" }, [track(1, "rus"), track(3, "?")]);
    await panel.get("select").setValue(3);
    await panel.get("button").trigger("click");
    expect(panel.emitted("start")).toEqual([[3]]);
  });

  it("во время работы — проценты и отмена", async () => {
    const panel = render({ status: "running", progress: 0.427 });
    expect(panel.text()).toContain("42 %");
    await panel.get("button").trigger("click");
    expect(panel.emitted("cancel")).toHaveLength(1);
  });

  it("ошибка видна, можно повторить или оставить как есть", async () => {
    const panel = render({ status: "failed", message: "Не хватило места" });
    expect(panel.get('[role="alert"]').text()).toBe("Не хватило места");
    const [retry, leave] = panel.findAll("button");
    expect(retry!.text()).toBe("Повторить");
    await leave!.trigger("click");
    expect(panel.emitted("dismiss")).toHaveLength(1);
  });
});
