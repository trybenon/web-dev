// @vitest-environment jsdom

import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import { serverExamples, type Presence } from "@watch-together/shared";
import type { PeerView, RoomView, SourceView, SyncHealth } from "../sync";
import SyncActions from "./SyncActions.vue";

function peer(
  peerId: string,
  name: string,
  changes: Partial<Presence> = {},
): PeerView {
  return {
    peerId,
    name,
    connection: "online",
    presence: {
      readyState: 4,
      bufferedAheadMs: 5_000,
      playerState: "playing",
      hasSource: true,
      deviationMs: 0,
      deviationAt: 0,
      appliedRev: 1,
      rttMs: 20,
      health: "ok",
      ...changes,
    },
  };
}

const room: RoomView = {
  roomId: "r",
  you: "me",
  peers: [peer("me", "Аня"), peer("p", "Петя", { readyState: 1 })],
};

function render(
  props: Partial<{
    room: RoomView;
    source: SourceView;
    playing: boolean;
    health: SyncHealth;
  }>,
) {
  return mount(SyncActions, {
    props: { room, playing: true, health: "ok", ...props },
  });
}

describe("SyncActions", () => {
  it("контур сдался — кнопка «Синхронизироваться заново» шлёт resync", async () => {
    const wrapper = render({ health: "failed" });
    expect(wrapper.text()).toContain("Не удалось синхронизироваться");
    await wrapper.get("button").trigger("click");
    expect(wrapper.emitted("resync")).toHaveLength(1);
    expect(wrapper.emitted("wait")).toBeUndefined();
  });

  it("файл Пети не совпал с общим — ждать его бесполезно, кнопки нет", () => {
    const { source } = serverExamples.sourceState.payload;
    const wrapper = render({
      source: { source, checks: [{ peerId: "p", ok: false }] },
    });
    expect(wrapper.find("button").exists()).toBe(false);
  });

  it("комната играет, Петя грузится — «Подождать» шлёт wait", async () => {
    const wrapper = render({});
    expect(wrapper.text()).toContain("Отстаёт: Петя");
    await wrapper.get("button").trigger("click");
    expect(wrapper.emitted("wait")).toHaveLength(1);
  });

  it("на паузе или когда все готовы — ничего не показывает", () => {
    expect(render({ playing: false }).find("button").exists()).toBe(false);
    const allReady: RoomView = { ...room, peers: [peer("me", "Аня")] };
    expect(render({ room: allReady }).find("button").exists()).toBe(false);
  });

  it("свой отказ важнее чужого отставания", () => {
    const wrapper = render({ health: "failed" });
    expect(wrapper.findAll("button")).toHaveLength(1);
    expect(wrapper.get("button").text()).toBe("Синхронизироваться заново");
  });
});
