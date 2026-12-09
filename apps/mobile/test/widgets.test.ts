import assert from "node:assert/strict";
import test from "node:test";

import type { MobileTaskListItem } from "@ega/contracts/mobile";

import {
  buildWidgetSnapshot,
  serializeWidgetSnapshot,
} from "../src/features/widgets/snapshot";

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

const todayIso = "2026-12-08";

test("widget snapshot lists overdue first, then today, capped at four rows", () => {
  const snapshot = buildWidgetSnapshot({
    tasks: [
      task("today-2", "2026-12-08"),
      task("overdue-2", "2026-12-07"),
      task("today-1", "2026-12-08"),
      task("overdue-1", "2026-12-05"),
      task("today-3", "2026-12-08"),
      task("upcoming", "2026-12-20"),
      task("no-date", null),
    ],
    activeSession: null,
    queuedCount: 0,
    todayIso,
  });

  assert.deepEqual(
    snapshot.tasks.map((item) => item.id),
    ["overdue-1", "overdue-2", "today-2", "today-1"],
  );
  assert.deepEqual(
    snapshot.tasks.map((item) => item.overdue),
    [true, true, false, false],
  );
  // Full section counts, not the capped row count.
  assert.equal(snapshot.overdueCount, 2);
  assert.equal(snapshot.todayCount, 3);
  assert.equal(snapshot.tasks[0]?.projectName, "Life");
});

test("widget snapshot carries the queued count and a parsed active timer", () => {
  const snapshot = buildWidgetSnapshot({
    tasks: [task("today", "2026-12-08")],
    activeSession: {
      sessionId: "session-1",
      taskTitle: "Write plan",
      startedAt: "2026-12-08T09:00:00.000Z",
    },
    queuedCount: 3,
    todayIso,
  });

  assert.equal(snapshot.queuedCount, 3);
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.signedIn, true);
  assert.equal(snapshot.todayIso, todayIso);
  assert.deepEqual(snapshot.activeTimer, {
    sessionId: "session-1",
    taskTitle: "Write plan",
    startedAtMs: Date.parse("2026-12-08T09:00:00.000Z"),
  });
});

test("an invalid timer start is dropped instead of rendering a bogus timer", () => {
  const snapshot = buildWidgetSnapshot({
    tasks: [],
    activeSession: {
      sessionId: "session-1",
      taskTitle: "Write plan",
      startedAt: "not-a-date",
    },
    queuedCount: -2,
    todayIso,
  });

  assert.equal(snapshot.activeTimer, null);
  assert.equal(snapshot.queuedCount, 0);
});

test("full-set counters override page counts when the loaded page is truncated", () => {
  const snapshot = buildWidgetSnapshot({
    tasks: [task("overdue-1", "2026-12-05"), task("today-1", "2026-12-08")],
    activeSession: null,
    queuedCount: 0,
    todayIso,
    counts: { overdueCount: 9, todayCount: 7 },
  });

  assert.equal(snapshot.overdueCount, 9);
  assert.equal(snapshot.todayCount, 7);
  // Rows still come from the loaded page.
  assert.deepEqual(
    snapshot.tasks.map((item) => item.id),
    ["overdue-1", "today-1"],
  );
});

test("serialization is stable so the syncer can skip redundant writes", () => {
  const input = {
    tasks: [task("today", "2026-12-08")],
    activeSession: null,
    queuedCount: 1,
    todayIso,
  };
  assert.equal(
    serializeWidgetSnapshot(buildWidgetSnapshot(input)),
    serializeWidgetSnapshot(buildWidgetSnapshot(input)),
  );
});
