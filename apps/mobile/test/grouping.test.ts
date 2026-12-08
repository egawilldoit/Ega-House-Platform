import assert from "node:assert/strict";
import test from "node:test";

import type { MobileTaskListItem } from "@ega/contracts/mobile";

import {
  addDaysIso,
  formatShortDate,
  getLocalTodayIso,
  getNextMondayIso,
  groupActiveTasks,
  isBacklogTask,
} from "../src/features/tasks/grouping";
import { computeQuickReminderIso } from "../src/features/tasks/reminders";

function task(
  id: string,
  dueDate: string | null,
  overrides: Partial<MobileTaskListItem> = {},
): MobileTaskListItem {
  return {
    id,
    title: id,
    description: null,
    blockedReason: null,
    status: "todo",
    priority: "medium",
    dueDate,
    plannedForDate: null,
    archivedAt: null,
    estimateMinutes: null,
    updatedAt: "2026-12-08T00:00:00.000Z",
    focusRank: null,
    trackedDurationSeconds: 0,
    project: { id: "project-1", name: "Life", slug: null },
    goal: null,
    reminders: [],
    recurrence: null,
    ...overrides,
  };
}

test("today is the local calendar date, never a UTC-shifted one", () => {
  assert.equal(getLocalTodayIso(new Date(2026, 11, 8, 23, 30)), "2026-12-08");
  assert.equal(getLocalTodayIso(new Date(2026, 0, 1, 0, 30)), "2026-01-01");
});

test("day arithmetic crosses month and year boundaries locally", () => {
  assert.equal(addDaysIso("2026-12-31", 1), "2027-01-01");
  assert.equal(addDaysIso("2026-03-01", -1), "2026-02-28");
  assert.equal(addDaysIso("2026-12-08", 7), "2026-12-15");
});

test("next Monday is strictly after today", () => {
  assert.equal(getNextMondayIso("2026-12-08"), "2026-12-14");
  assert.equal(getNextMondayIso("2026-12-14"), "2026-12-21");
});

test("short dates use relative words and add the year only when different", () => {
  const today = "2026-12-08";
  assert.equal(formatShortDate("2026-12-08", today), "Today");
  assert.equal(formatShortDate("2026-12-09", today), "Tomorrow");
  assert.equal(formatShortDate("2026-12-07", today), "Yesterday");
  assert.equal(formatShortDate("2026-12-20", today), "Dec 20");
  assert.equal(formatShortDate("2027-01-05", today), "Jan 5, 2027");
  assert.equal(formatShortDate("2026-12-08T09:30:00.000Z", today), "Today");
});

test("active tasks group into overdue, today, sorted upcoming, and no date", () => {
  const sections = groupActiveTasks(
    [
      task("today", "2026-12-08"),
      task("upcoming-late", "2026-12-12"),
      task("overdue-newer", "2026-12-06"),
      task("no-date", null),
      task("upcoming-soon", "2026-12-10"),
      task("overdue-older", "2026-12-05"),
    ],
    "2026-12-08",
  );

  assert.deepEqual(
    sections.map((section) => [section.key, section.data.map((item) => item.id)]),
    [
      ["overdue", ["overdue-older", "overdue-newer"]],
      ["today", ["today"]],
      ["upcoming", ["upcoming-soon", "upcoming-late"]],
      ["no-date", ["no-date"]],
    ],
  );
  assert.deepEqual(
    sections.map((section) => section.tone),
    ["urgent", "accent", "muted", "muted"],
  );
});

test("empty sections are omitted", () => {
  const sections = groupActiveTasks([task("today", "2026-12-08")], "2026-12-08");
  assert.deepEqual(
    sections.map((section) => section.key),
    ["today"],
  );
});

test("backlog is open work with no due date and no Today plan", () => {
  assert.equal(isBacklogTask(task("undated", null)), true);
  assert.equal(isBacklogTask(task("due", "2026-12-08")), false);
  assert.equal(isBacklogTask(task("planned", null, { plannedForDate: "2026-12-08" })), false);
  assert.equal(isBacklogTask(task("done", null, { status: "done" })), false);
});

test("quick reminders resolve to local date-time input values", () => {
  const now = new Date(2026, 11, 8, 9, 30);
  assert.equal(computeQuickReminderIso("in1h", now), "2026-12-08T10:30");
  assert.equal(computeQuickReminderIso("tonight", now), "2026-12-08T20:00");
  assert.equal(computeQuickReminderIso("tomorrow9am", now), "2026-12-09T09:00");
});

test("tonight rolls to tomorrow once 8 PM has passed", () => {
  assert.equal(
    computeQuickReminderIso("tonight", new Date(2026, 11, 8, 21, 0)),
    "2026-12-09T20:00",
  );
});

test("in one hour crosses midnight and the year locally", () => {
  assert.equal(
    computeQuickReminderIso("in1h", new Date(2026, 11, 31, 23, 30)),
    "2027-01-01T00:30",
  );
});
