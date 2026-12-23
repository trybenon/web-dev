import { expect, it } from "vitest";
import { formatTime } from "./format-time";

it.each([
  [0, "0:00"],
  [67.9, "1:07"],
  [3_599, "59:59"],
  [3_600, "1:00:00"],
  [9_190, "2:33:10"],
  [36_065, "10:01:05"],
  [-1, "0:00"],
])("%d с → %s", (seconds, text) => {
  expect(formatTime(seconds)).toBe(text);
});
