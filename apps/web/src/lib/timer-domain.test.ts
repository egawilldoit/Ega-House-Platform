import assert from "node:assert/strict";
import test from "node:test";

import {
  ACTIVE_TIMER_LONG_RUNNING_THRESHOLD_SECONDS,
  classifyTimerResumeGap,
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

test("classifies a same-day pause under an hour as a resume", () => {
  assert.equal(
    classifyTimerResumeGap({
      nowIso: "2026-04-21T10:00:00.000Z",
      previousEndedAtIso: "2026-04-21T09:30:00.000Z",
      timezone: "UTC",
    }),
    "resume_same_day",
  );
});

test("classifies exactly 60 minutes as a fresh start after a gap", () => {
  assert.equal(
    classifyTimerResumeGap({
      nowIso: "2026-04-21T10:00:00.000Z",
      previousEndedAtIso: "2026-04-21T09:00:00.000Z",
      timezone: "UTC",
    }),
    "restart_after_gap",
  );
});

test("classifies any overnight gap as a fresh start, even when it is short", () => {
  assert.equal(
    classifyTimerResumeGap({
      nowIso: "2026-04-21T00:10:00.000Z",
      previousEndedAtIso: "2026-04-20T23:50:00.000Z",
      timezone: "UTC",
    }),
    "restart_after_gap",
  );
});

test("uses the owner-local calendar day for the overnight boundary", () => {
  // Both instants are on Apr 21 UTC, but they straddle local midnight in
  // Los Angeles (16:50 local Apr 20 → 00:10 local Apr 21).
  assert.equal(
    classifyTimerResumeGap({
      nowIso: "2026-04-21T07:10:00.000Z",
      previousEndedAtIso: "2026-04-20T23:50:00.000Z",
      timezone: "America/Los_Angeles",
    }),
    "restart_after_gap",
  );
});

test("has no previous session or an invalid one as a plain start", () => {
  assert.equal(
    classifyTimerResumeGap({
      nowIso: "2026-04-21T10:00:00.000Z",
      previousEndedAtIso: null,
      timezone: "UTC",
    }),
    "start",
  );
  assert.equal(
    classifyTimerResumeGap({
      nowIso: "2026-04-21T10:00:00.000Z",
      previousEndedAtIso: "not-a-date",
      timezone: "UTC",
    }),
    "start",
  );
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
