import assert from "node:assert/strict";
import test from "node:test";

import {
  ACTIVE_TIMER_LONG_RUNNING_THRESHOLD_SECONDS,
  buildTimerSessionDaySegments,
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

test("single-day sessions keep exactly one segment with their original instants", () => {
  const segments = buildTimerSessionDaySegments({
    startedAtIso: "2026-08-10T09:00:00.000Z",
    endedAtIso: "2026-08-10T10:30:00.000Z",
    timezone: "UTC",
  });

  assert.deepEqual(segments, [
    {
      dayKey: "2026-08-10",
      startedAtIso: "2026-08-10T09:00:00.000Z",
      endedAtIso: "2026-08-10T10:30:00.000Z",
      durationSeconds: 5400,
    },
  ]);
});

test("a midnight-crossing session splits at local midnight without losing a second", () => {
  const segments = buildTimerSessionDaySegments({
    startedAtIso: "2026-08-10T23:30:00.000Z",
    endedAtIso: "2026-08-11T00:30:00.000Z",
    timezone: "UTC",
  });

  assert.deepEqual(segments, [
    {
      dayKey: "2026-08-10",
      startedAtIso: "2026-08-10T23:30:00.000Z",
      endedAtIso: "2026-08-11T00:00:00.000Z",
      durationSeconds: 1800,
    },
    {
      dayKey: "2026-08-11",
      startedAtIso: "2026-08-11T00:00:00.000Z",
      endedAtIso: "2026-08-11T00:30:00.000Z",
      durationSeconds: 1800,
    },
  ]);
});

test("multi-day sessions produce one segment per local day with exact totals", () => {
  const startedAtIso = "2026-08-10T22:00:00.000Z";
  const endedAtIso = "2026-08-13T02:00:00.000Z";
  const segments = buildTimerSessionDaySegments({
    startedAtIso,
    endedAtIso,
    timezone: "UTC",
  });

  assert.deepEqual(
    segments.map((segment) => segment.dayKey),
    ["2026-08-10", "2026-08-11", "2026-08-12", "2026-08-13"],
  );
  assert.equal(
    segments.reduce((total, segment) => total + segment.durationSeconds, 0),
    Math.floor((Date.parse(endedAtIso) - Date.parse(startedAtIso)) / 1000),
  );
  for (let index = 1; index < segments.length; index += 1) {
    assert.equal(segments[index].startedAtIso, segments[index - 1].endedAtIso);
  }
  assert.equal(segments[segments.length - 1].endedAtIso, endedAtIso);
});

test("splitting follows the owner timezone rather than UTC", () => {
  // 23:00 in Los Angeles is still Aug 10; UTC is already Aug 11.
  const segments = buildTimerSessionDaySegments({
    startedAtIso: "2026-08-11T06:00:00.000Z",
    endedAtIso: "2026-08-11T08:00:00.000Z",
    timezone: "America/Los_Angeles",
  });

  assert.deepEqual(
    segments.map((segment) => segment.dayKey),
    ["2026-08-10", "2026-08-11"],
  );

  const utc = buildTimerSessionDaySegments({
    startedAtIso: "2026-08-11T06:00:00.000Z",
    endedAtIso: "2026-08-11T08:00:00.000Z",
    timezone: "UTC",
  });
  assert.equal(utc.length, 1);
});

test("a DST-transition night splits with the real elapsed total", () => {
  // Mar 7 23:00 EST → Mar 8 10:00 EDT: 10 real hours, and local midnight is 05:00Z.
  const segments = buildTimerSessionDaySegments({
    startedAtIso: "2026-03-08T04:00:00.000Z",
    endedAtIso: "2026-03-08T14:00:00.000Z",
    timezone: "America/New_York",
  });

  assert.deepEqual(
    segments.map((segment) => ({
      dayKey: segment.dayKey,
      startedAtIso: segment.startedAtIso,
      endedAtIso: segment.endedAtIso,
    })),
    [
      {
        dayKey: "2026-03-07",
        startedAtIso: "2026-03-08T04:00:00.000Z",
        endedAtIso: "2026-03-08T05:00:00.000Z",
      },
      {
        dayKey: "2026-03-08",
        startedAtIso: "2026-03-08T05:00:00.000Z",
        endedAtIso: "2026-03-08T14:00:00.000Z",
      },
    ],
  );
  assert.equal(
    segments.reduce((total, segment) => total + segment.durationSeconds, 0),
    10 * 3600,
  );
});

test("non-positive and invalid intervals produce no segments", () => {
  assert.deepEqual(
    buildTimerSessionDaySegments({
      startedAtIso: "2026-08-10T10:00:00.000Z",
      endedAtIso: "2026-08-10T10:00:00.000Z",
      timezone: "UTC",
    }),
    [],
  );
  assert.deepEqual(
    buildTimerSessionDaySegments({
      startedAtIso: "not-a-date",
      endedAtIso: "2026-08-10T10:00:00.000Z",
      timezone: "UTC",
    }),
    [],
  );
});

test("a sub-second tail past midnight keeps the true end instant", () => {
  // The canonical primitive drops a day that floors to zero seconds. The final
  // row must still carry the real end, and whole-second totals are preserved.
  const segments = buildTimerSessionDaySegments({
    startedAtIso: "2026-08-10T23:59:00.000Z",
    endedAtIso: "2026-08-11T00:00:00.500Z",
    timezone: "UTC",
  });

  assert.equal(segments.length, 1);
  assert.equal(segments[0].endedAtIso, "2026-08-11T00:00:00.500Z");
  assert.equal(segments[0].durationSeconds, 60);
});
