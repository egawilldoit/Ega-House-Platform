import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_WORK_SCHEDULE } from "@ega/domain/tracking";

import {
  buildLogSessionTiming,
  formatDurationMinutes,
  formatLogTime,
  getDefaultLogTimes,
  pickDefaultTaskId,
  shiftLogTime,
  validateLogSessionForm,
} from "../src/features/tracking/logSession";
import {
  isValidWorkHours,
  patchTrackingSettings,
  toggleWorkWeekday,
  type TrackingSettings,
} from "../src/features/tracking/settingsPatch";
import { buildTodayTrackingView } from "../src/features/tracking/today";

test("log form converts local wall times for today and yesterday to UTC instants", () => {
  const now = new Date("2026-12-22T12:00:00.000Z");
  const today = buildLogSessionTiming({
    day: "today",
    startTime: "09:30",
    endTime: "10:45",
    now,
    timezone: "Europe/Paris",
  });
  assert.deepEqual(today, {
    ok: true,
    date: "2026-12-22",
    startedAt: "2026-12-22T08:30:00.000Z",
    endedAt: "2026-12-22T09:45:00.000Z",
    durationMinutes: 75,
  });

  const yesterday = buildLogSessionTiming({
    day: "yesterday",
    startTime: "09:00",
    endTime: "10:00",
    now,
    timezone: "Europe/Paris",
  });
  assert.equal(yesterday.ok, true);
  if (yesterday.ok) {
    assert.equal(yesterday.date, "2026-12-21");
    assert.equal(yesterday.startedAt, "2026-12-21T08:00:00.000Z");
    assert.equal(yesterday.endedAt, "2026-12-21T09:00:00.000Z");
  }
});

test("log form validation rejects missing task, bad times, inverted range, and future end", () => {
  const now = new Date("2026-12-22T12:00:00.000Z");
  const base = {
    taskId: "task-1",
    day: "today" as const,
    startTime: "09:00",
    endTime: "10:00",
    now,
    timezone: "UTC",
  };

  assert.deepEqual(validateLogSessionForm({ ...base, taskId: null }), {
    ok: false,
    error: "Choose a task.",
  });
  assert.deepEqual(validateLogSessionForm({ ...base, startTime: "9:00" }), {
    ok: false,
    error: "Use HH:MM for start and end, e.g. 09:30.",
  });
  assert.deepEqual(validateLogSessionForm({ ...base, startTime: "11:00", endTime: "10:00" }), {
    ok: false,
    error: "End time must be after start time.",
  });
  assert.deepEqual(validateLogSessionForm({ ...base, startTime: "12:00", endTime: "13:00" }), {
    ok: false,
    error: "End time cannot be in the future.",
  });

  const valid = validateLogSessionForm(base);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.startedAt, "2026-12-22T09:00:00.000Z");
    assert.equal(valid.endedAt, "2026-12-22T10:00:00.000Z");
    assert.equal(valid.durationMinutes, 60);
  }
});

test("time helpers shift HH:MM, format durations, and pick default task/time", () => {
  assert.equal(shiftLogTime("09:45", 15), "10:00");
  assert.equal(shiftLogTime("09:15", -15), "09:00");
  assert.equal(shiftLogTime("23:50", 15), "00:05");
  assert.equal(shiftLogTime("bad", 15), "bad");
  assert.equal(formatLogTime(24 * 60 + 5), "00:05");
  assert.equal(formatDurationMinutes(75), "1h 15m");
  assert.equal(formatDurationMinutes(60), "1h");
  assert.equal(formatDurationMinutes(45), "45m");
  assert.equal(pickDefaultTaskId(["task-1", "task-2"], "task-2"), "task-2");
  assert.equal(pickDefaultTaskId(["task-1"], "task-9"), null);
  assert.deepEqual(getDefaultLogTimes(new Date("2026-12-22T12:00:00.000Z"), "UTC"), {
    day: "today",
    startTime: "11:00",
    endTime: "12:00",
  });
});

test("today view lists sessions and untracked work-hour gaps", () => {
  const view = buildTodayTrackingView({
    now: new Date("2026-12-22T12:00:00.000Z"),
    timezone: "UTC",
    schedule: DEFAULT_WORK_SCHEDULE,
    sessions: [
      {
        id: "session-1",
        taskId: "task-1",
        taskTitle: "Write plan",
        projectName: "House",
        startedAt: "2026-12-22T09:30:00.000Z",
        endedAt: "2026-12-22T10:30:00.000Z",
      },
    ],
  });

  assert.equal(view.isWorkDay, true);
  assert.equal(view.totalMinutes, 60);
  assert.deepEqual(view.sessions, [
    {
      id: "session-1",
      taskId: "task-1",
      taskTitle: "Write plan",
      projectName: "House",
      startLabel: "09:30",
      endLabel: "10:30",
      durationMinutes: 60,
      durationLabel: "1h",
      running: false,
    },
  ]);
  assert.deepEqual(view.gaps, [
    {
      key: "2026-12-22T09:00:00.000Z|2026-12-22T09:30:00.000Z",
      startIso: "2026-12-22T09:00:00.000Z",
      endIso: "2026-12-22T09:30:00.000Z",
      startLabel: "09:00",
      endLabel: "09:30",
      label: "09:00–09:30",
      minutes: 30,
      durationLabel: "30m",
    },
    {
      key: "2026-12-22T10:30:00.000Z|2026-12-22T12:00:00.000Z",
      startIso: "2026-12-22T10:30:00.000Z",
      endIso: "2026-12-22T12:00:00.000Z",
      startLabel: "10:30",
      endLabel: "12:00",
      label: "10:30–12:00",
      minutes: 90,
      durationLabel: "1h 30m",
    },
  ]);
});

test("today view clips a cross-midnight session to the local day", () => {
  const view = buildTodayTrackingView({
    now: new Date("2026-12-22T12:00:00.000Z"),
    timezone: "UTC",
    schedule: DEFAULT_WORK_SCHEDULE,
    sessions: [
      {
        id: "session-overnight",
        taskId: "task-1",
        taskTitle: "Late work",
        projectName: null,
        startedAt: "2026-12-21T23:30:00.000Z",
        endedAt: "2026-12-22T00:30:00.000Z",
      },
    ],
  });

  assert.equal(view.sessions.length, 1);
  assert.equal(view.sessions[0]?.durationMinutes, 30);
  assert.equal(view.sessions[0]?.durationLabel, "30m");
  assert.equal(view.totalMinutes, 30);
});

test("today view shows no gaps on a non-work day or when today is muted", () => {
  const sessions = [
    {
      id: "session-1",
      taskId: "task-1",
      taskTitle: "Write plan",
      projectName: null,
      startedAt: "2026-12-20T09:30:00.000Z",
      endedAt: "2026-12-20T10:30:00.000Z",
    },
  ];
  const sunday = buildTodayTrackingView({
    now: new Date("2026-12-20T12:00:00.000Z"),
    timezone: "UTC",
    schedule: DEFAULT_WORK_SCHEDULE,
    sessions,
  });
  assert.equal(sunday.isWorkDay, false);
  assert.deepEqual(sunday.gaps, []);

  const muted = buildTodayTrackingView({
    now: new Date("2026-12-22T12:00:00.000Z"),
    timezone: "UTC",
    schedule: DEFAULT_WORK_SCHEDULE,
    sessions: [],
    mutedDate: "2026-12-22",
  });
  assert.equal(muted.isWorkDay, false);
  assert.deepEqual(muted.gaps, []);
});

test("settings patching normalizes schedules and toggles weekdays without mutating", () => {
  const current: TrackingSettings = {
    enabled: true,
    schedule: DEFAULT_WORK_SCHEDULE,
    mutedDate: null,
  };
  const patched = patchTrackingSettings(current, {
    enabled: false,
    schedule: { ...DEFAULT_WORK_SCHEDULE, weekdays: [5, 1, 3], nudgeMinutes: 60 },
    mutedDate: "2026-12-22",
  });

  assert.equal(patched.enabled, false);
  assert.deepEqual(patched.schedule.weekdays, [1, 3, 5]);
  assert.equal(patched.schedule.nudgeMinutes, 60);
  assert.equal(patched.mutedDate, "2026-12-22");
  assert.equal(current.enabled, true);
  assert.equal(current.mutedDate, null);

  const invalid = patchTrackingSettings(current, {
    schedule: { ...DEFAULT_WORK_SCHEDULE, start: "20:00", end: "09:00" },
  });
  assert.equal(invalid.schedule.start, DEFAULT_WORK_SCHEDULE.start);
  assert.equal(invalid.schedule.end, DEFAULT_WORK_SCHEDULE.end);

  assert.deepEqual(toggleWorkWeekday(DEFAULT_WORK_SCHEDULE, 1).weekdays, [2, 3, 4, 5]);
  assert.deepEqual(toggleWorkWeekday(DEFAULT_WORK_SCHEDULE, 6).weekdays, [1, 2, 3, 4, 5, 6]);
  assert.equal(isValidWorkHours("09:00", "18:00"), true);
  assert.equal(isValidWorkHours("18:00", "09:00"), false);
  assert.equal(isValidWorkHours("9:00", "18:00"), false);
});
