import assert from "node:assert/strict";
import test from "node:test";

import {
  ACTIVE_TIMER_LONG_RUNNING_THRESHOLD_SECONDS,
  formatDurationClock,
  formatDurationHourMinute,
  isActiveTimerLongRunning,
  parseDurationMinutes,
} from "./timer-domain";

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

test("flags an active session only after the three-hour threshold", () => {
  assert.equal(ACTIVE_TIMER_LONG_RUNNING_THRESHOLD_SECONDS, 3 * 60 * 60);
  assert.equal(isActiveTimerLongRunning(0), false);
  assert.equal(isActiveTimerLongRunning(ACTIVE_TIMER_LONG_RUNNING_THRESHOLD_SECONDS), false);
  assert.equal(isActiveTimerLongRunning(ACTIVE_TIMER_LONG_RUNNING_THRESHOLD_SECONDS + 1), true);
});

test("parses the shorthand durations used by manual session logging", () => {
  assert.equal(parseDurationMinutes("45m"), 45);
  assert.equal(parseDurationMinutes("90m"), 90);
  assert.equal(parseDurationMinutes("1h"), 60);
  assert.equal(parseDurationMinutes("1h 30m"), 90);
  assert.equal(parseDurationMinutes("1h30m"), 90);
  assert.equal(parseDurationMinutes("2 h 5 min"), 125);
  assert.equal(parseDurationMinutes("0m"), 0);
  assert.equal(parseDurationMinutes(""), null);
  assert.equal(parseDurationMinutes("90"), null);
  assert.equal(parseDurationMinutes("-30m"), null);
  assert.equal(parseDurationMinutes("1.5h"), null);
});
