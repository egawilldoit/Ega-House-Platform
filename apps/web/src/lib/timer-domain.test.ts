import assert from "node:assert/strict";
import test from "node:test";

import { formatDurationClock, formatDurationHourMinute } from "./timer-domain";

test("formats elapsed time as a zero-padded hour/minute/second clock", () => {
  assert.equal(formatDurationClock(0), "00:00:00");
  assert.equal(formatDurationClock(65), "00:01:05");
  assert.equal(formatDurationClock(3661), "01:01:01");
  assert.equal(formatDurationClock(360_000), "100:00:00");
});

test("formats the tab title clock at hour/minute precision", () => {
  assert.equal(formatDurationHourMinute(0), "00:00");
  assert.equal(formatDurationHourMinute(65), "00:01");
  assert.equal(formatDurationHourMinute(3600 + 14 * 60 + 59), "01:14");
  assert.equal(formatDurationHourMinute(-30), "00:00");
});
