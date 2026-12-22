import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_WORK_SCHEDULE as schedule,
  findUntrackedGaps,
  getWorkWindow,
  isWithinWorkHours,
  normalizeWorkSchedule,
  planTrackingNudges,
} from "../src/tracking";

const timezone = "Europe/Paris"; // UTC+1 in December
const at = (time: string, day = "22") => new Date(`2026-12-${day}T${time}:00Z`);
const window = { startIso: at("08:00").toISOString(), endIso: at("17:00").toISOString() };

test("work window follows local time and skips non-work days", () => {
  assert.deepEqual(getWorkWindow("2026-12-22", timezone, schedule), window);
  assert.equal(getWorkWindow("2026-12-26", timezone, schedule), null); // Saturday
  assert.equal(isWithinWorkHours(at("08:00"), timezone, schedule), true);
  assert.equal(isWithinWorkHours(at("07:59"), timezone, schedule), false);
  assert.equal(isWithinWorkHours(at("17:00"), timezone, schedule), false);
});

test("gaps merge overlapping sessions, clip to now, and drop short breaks", () => {
  const gaps = findUntrackedGaps({
    window,
    now: at("13:00"),
    sessions: [
      { startedAt: at("10:00").toISOString(), endedAt: at("11:00").toISOString() },
      { startedAt: at("09:00").toISOString(), endedAt: at("10:30").toISOString() },
      { startedAt: at("11:10").toISOString(), endedAt: at("12:00").toISOString() },
    ],
  });
  assert.deepEqual(gaps.map(({ startIso, minutes }) => [startIso.slice(11, 16), minutes]), [
    ["08:00", 60],
    ["12:00", 60],
  ]);
});

test("a running session leaves no gap after it and a future window has none", () => {
  assert.deepEqual(findUntrackedGaps({
    window, now: at("13:00"), sessions: [{ startedAt: at("07:00").toISOString(), endedAt: null }],
  }), []);
  assert.deepEqual(findUntrackedGaps({ window, now: at("06:00"), sessions: [] }), []);
});

test("idle nudges count from the last stop and do not drift when replanned", () => {
  const plan = (now: Date) => planTrackingNudges({
    now, timezone, schedule, activeStartedAt: null, lastStoppedAt: at("10:00").toISOString(), days: 1,
  });
  assert.equal(plan(at("10:05"))[0].atIso, at("10:45").toISOString());
  assert.equal(plan(at("10:40"))[0].atIso, at("10:45").toISOString());
  assert.deepEqual(plan(at("16:50")), [{ kind: "end_of_day", atIso: at("17:00").toISOString() }]);
});

test("a running timer replaces today's idle nudges with long-session checks", () => {
  const nudges = planTrackingNudges({
    now: at("10:00"), timezone, schedule, activeStartedAt: at("09:00").toISOString(), lastStoppedAt: null, days: 1,
  });
  assert.deepEqual(nudges.map((nudge) => nudge.kind), ["long_session", "long_session", "long_session", "end_of_day"]);
  assert.equal(nudges[0].atIso, at("11:00").toISOString());
});

test("muting today keeps tomorrow", () => {
  const nudges = planTrackingNudges({
    now: at("09:00"), timezone, schedule, activeStartedAt: null, lastStoppedAt: null, mutedDate: "2026-12-22", days: 2,
  });
  assert.equal(nudges[0].kind, "start_day");
  assert.equal(nudges[0].atIso, at("08:00", "23").toISOString());
});

test("stored schedules are repaired, and an empty week is respected", () => {
  assert.deepEqual(normalizeWorkSchedule(null), schedule);
  const repaired = normalizeWorkSchedule({ weekdays: [], start: "18:00", end: "09:00", nudgeMinutes: 1 });
  assert.deepEqual(repaired.weekdays, []);
  assert.equal(repaired.start, "09:00");
  assert.equal(repaired.nudgeMinutes, 45);
});
