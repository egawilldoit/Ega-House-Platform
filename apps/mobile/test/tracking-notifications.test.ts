import assert from "node:assert/strict";
import test from "node:test";

import type { MobileTaskListItem, MobileTaskReminder } from "@ega/contracts/mobile";

import {
  TASK_REMINDER_PREFIX,
  TRACKING_NUDGE_PREFIX,
  buildTrackingNotifications,
  createTrackingNotificationReconciler,
  diffTrackingNotifications,
  foregroundNotificationBehavior,
  pendingTaskReminders,
  type DesiredNotification,
  type ScheduledNotificationSnapshot,
  type TrackingNotificationAdapter,
} from "../src/features/notifications/trackingNotifications";
import {
  TRACKING_ACTION_CONTINUE,
  TRACKING_ACTION_NOT_TODAY,
  TRACKING_NUDGE_CATEGORY_ID,
} from "../src/features/notifications/channels";

function reminder(
  overrides: Partial<MobileTaskReminder> & Pick<MobileTaskReminder, "id" | "remindAt">,
): MobileTaskReminder {
  return {
    id: overrides.id,
    taskId: overrides.taskId ?? "task-1",
    remindAt: overrides.remindAt,
    channel: "email",
    deliveryMode: overrides.deliveryMode ?? "push",
    status: overrides.status ?? "pending",
    sentAt: null,
    failureReason: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function task(
  id: string,
  title: string,
  reminders: MobileTaskReminder[],
  archivedAt: string | null = null,
): MobileTaskListItem {
  return {
    id,
    title,
    description: null,
    blockedReason: null,
    status: "todo",
    priority: "medium",
    dueDate: null,
    plannedForDate: null,
    archivedAt,
    estimateMinutes: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
    focusRank: null,
    trackedDurationSeconds: 0,
    project: { id: "project-1", name: "EGA", slug: "ega" },
    goal: null,
    reminders,
    recurrence: null,
  };
}

function desired(overrides: Partial<DesiredNotification> & Pick<DesiredNotification, "identifier" | "atMs">): DesiredNotification {
  return {
    identifier: overrides.identifier,
    title: overrides.title ?? "Title",
    body: overrides.body ?? "Body",
    atMs: overrides.atMs,
    data: overrides.data ?? { kind: "tracking", nudge: "start_day" },
    categoryIdentifier: overrides.categoryIdentifier ?? null,
  };
}

function snapshot(
  overrides: Partial<ScheduledNotificationSnapshot> & Pick<ScheduledNotificationSnapshot, "identifier" | "atMs">,
): ScheduledNotificationSnapshot {
  return {
    identifier: overrides.identifier,
    title: overrides.title ?? "Title",
    body: overrides.body ?? "Body",
    atMs: overrides.atMs,
    data: overrides.data ?? { kind: "tracking", nudge: "start_day" },
    categoryIdentifier: overrides.categoryIdentifier ?? null,
  };
}

test("the new nudge channel, category and actions have stable IDs", () => {
  assert.equal(TRACKING_NUDGE_CATEGORY_ID, "ega_tracking_nudge");
  assert.equal(TRACKING_ACTION_CONTINUE, "continue");
  assert.equal(TRACKING_ACTION_NOT_TODAY, "not-today");
});

test("builder maps every nudge kind to the owner's plain copy", () => {
  const nowMs = Date.parse("2026-12-07T08:00:00.000Z");
  const built = buildTrackingNotifications({
    nowMs,
    nudges: [
      { kind: "start_day", atIso: "2026-12-07T09:00:00.000Z" },
      { kind: "idle", atIso: "2026-12-07T09:45:00.000Z" },
      { kind: "long_session", atIso: "2026-12-07T11:00:00.000Z" },
      { kind: "end_of_day", atIso: "2026-12-07T18:00:00.000Z" },
    ],
    taskReminders: [],
  });

  assert.deepEqual(
    built.map((item) => [item.identifier, item.title, item.body]),
    [
      [`${TRACKING_NUDGE_PREFIX}start_day:2026-12-07T09:00:00.000Z`, "Start your timer?", "Your work day just started."],
      [`${TRACKING_NUDGE_PREFIX}idle:2026-12-07T09:45:00.000Z`, "No timer running", "Tap to continue where you left off."],
      [`${TRACKING_NUDGE_PREFIX}long_session:2026-12-07T11:00:00.000Z`, "Still working?", "Your timer has been running for a while."],
      [`${TRACKING_NUDGE_PREFIX}end_of_day:2026-12-07T18:00:00.000Z`, "Day finished", "Check today's untracked time."],
    ],
  );
  assert.equal(built[0]?.categoryIdentifier, TRACKING_NUDGE_CATEGORY_ID);
  assert.equal(built[1]?.categoryIdentifier, TRACKING_NUDGE_CATEGORY_ID);
  assert.equal(built[2]?.categoryIdentifier, null);
  assert.equal(built[3]?.categoryIdentifier, null);
  assert.deepEqual(built[0]?.data, { kind: "tracking", nudge: "start_day" });
});

test("task reminders include pending reminders in every delivery mode and skip other states", () => {
  const nowMs = Date.parse("2026-12-07T08:00:00.000Z");
  const tasks = [
    task("task-1", "Write plan", [
      reminder({ id: "r-push", remindAt: "2026-12-07T09:00:00.000Z", deliveryMode: "push" }),
      reminder({ id: "r-email", remindAt: "2026-12-07T09:05:00.000Z", deliveryMode: "email" }),
      reminder({ id: "r-both", remindAt: "2026-12-07T09:10:00.000Z", deliveryMode: "both" }),
      reminder({ id: "r-sent", remindAt: "2026-12-07T09:15:00.000Z", status: "sent" }),
      reminder({ id: "r-cancelled", remindAt: "2026-12-07T09:20:00.000Z", status: "cancelled" }),
      reminder({ id: "r-past", remindAt: "2026-12-07T07:59:59.000Z" }),
    ]),
    task("task-2", "Archived", [reminder({ id: "r-archived", remindAt: "2026-12-07T10:00:00.000Z" })], "2026-12-01T00:00:00.000Z"),
  ];

  const pending = pendingTaskReminders(tasks, nowMs);
  assert.deepEqual(
    pending.map((item) => [item.reminderId, item.taskTitle]),
    [
      ["r-push", "Write plan"],
      ["r-email", "Write plan"],
      ["r-both", "Write plan"],
    ],
  );

  const built = buildTrackingNotifications({
    nowMs,
    nudges: [],
    taskReminders: pending,
  });
  assert.deepEqual(
    built.map((item) => [item.identifier, item.title, item.body, item.categoryIdentifier]),
    [
      [`${TASK_REMINDER_PREFIX}r-push`, "Task reminder", "Write plan", null],
      [`${TASK_REMINDER_PREFIX}r-email`, "Task reminder", "Write plan", null],
      [`${TASK_REMINDER_PREFIX}r-both`, "Task reminder", "Write plan", null],
    ],
  );
  assert.deepEqual(built[0]?.data, {
    kind: "task-reminder",
    taskId: "task-1",
    reminderId: "r-push",
  });
});

test("builder drops past items, sorts soonest first and caps the total at 150", () => {
  const base = Date.parse("2026-12-07T08:00:00.000Z");
  const taskReminders = Array.from({ length: 200 }, (_, index) => ({
    reminderId: `r-${index}`,
    taskId: "task-1",
    taskTitle: `Task ${index}`,
    remindAt: new Date(base + (index + 1) * 60_000).toISOString(),
  }));

  const built = buildTrackingNotifications({
    nowMs: base,
    nudges: [
      { kind: "start_day", atIso: new Date(base - 60_000).toISOString() },
      { kind: "start_day", atIso: new Date(base + 30_000).toISOString() },
    ],
    taskReminders,
  });

  assert.equal(built.length, 150);
  assert.equal(built[0]?.identifier, `${TRACKING_NUDGE_PREFIX}start_day:${new Date(base + 30_000).toISOString()}`);
  assert.equal(built[1]?.identifier, `${TASK_REMINDER_PREFIX}r-0`);
  assert.equal(built[149]?.identifier, `${TASK_REMINDER_PREFIX}r-148`);
  for (let index = 1; index < built.length; index += 1) {
    assert.ok((built[index - 1]?.atMs ?? 0) <= (built[index]?.atMs ?? 0));
  }
});

test("diff cancels only unwanted or changed owned items and leaves unrelated and unchanged ones", () => {
  const unchanged = desired({ identifier: `${TRACKING_NUDGE_PREFIX}a`, atMs: 1000 });
  const changedOld = snapshot({
    identifier: `${TRACKING_NUDGE_PREFIX}b`,
    atMs: 2000,
    body: "old",
  });
  const changedNew = desired({
    identifier: `${TRACKING_NUDGE_PREFIX}b`,
    atMs: 2000,
    body: "new",
  });
  const replacedOld = snapshot({
    identifier: `${TASK_REMINDER_PREFIX}old`,
    atMs: 3000,
    data: { kind: "task-reminder" },
  });
  const missing = desired({
    identifier: `${TASK_REMINDER_PREFIX}missing`,
    atMs: 4000,
    data: { kind: "task-reminder" },
  });
  const unrelated = snapshot({ identifier: "other:keep", atMs: 5000 });

  const plan = diffTrackingNotifications(
    [unchanged, changedOld, replacedOld, unrelated],
    [unchanged, changedNew, missing],
  );

  assert.deepEqual(plan.cancel, [`${TRACKING_NUDGE_PREFIX}b`, `${TASK_REMINDER_PREFIX}old`]);
  assert.deepEqual(plan.schedule.map((item) => item.identifier), [`${TRACKING_NUDGE_PREFIX}b`, `${TASK_REMINDER_PREFIX}missing`]);
});

test("partial reconciliation leaves prefixes outside the managed scope alone", () => {
  const oldTracking = snapshot({ identifier: `${TRACKING_NUDGE_PREFIX}old`, atMs: 1000 });
  const oldTask = snapshot({
    identifier: `${TASK_REMINDER_PREFIX}old`,
    atMs: 2000,
    data: { kind: "task-reminder" },
  });
  const newTask = desired({
    identifier: `${TASK_REMINDER_PREFIX}new`,
    atMs: 3000,
    data: { kind: "task-reminder" },
  });

  const plan = diffTrackingNotifications(
    [oldTracking, oldTask],
    [newTask],
    [TASK_REMINDER_PREFIX],
  );

  assert.deepEqual(plan.cancel, [`${TASK_REMINDER_PREFIX}old`]);
  assert.deepEqual(plan.schedule.map((item) => item.identifier), [`${TASK_REMINDER_PREFIX}new`]);
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

test("reconciler serializes concurrent applies and is idempotent", async () => {
  const state = new Map<string, ScheduledNotificationSnapshot>();
  const calls: string[] = [];
  const firstGate = deferred();
  let gateUsed = false;

  const adapter: TrackingNotificationAdapter = {
    async getScheduled() {
      calls.push("get");
      if (!gateUsed) {
        gateUsed = true;
        await firstGate.promise;
      }
      return [...state.values()];
    },
    async cancel(identifier) {
      calls.push(`cancel:${identifier}`);
      state.delete(identifier);
    },
    async schedule(item) {
      calls.push(`schedule:${item.identifier}`);
      state.set(item.identifier, {
        identifier: item.identifier,
        title: item.title,
        body: item.body,
        atMs: item.atMs,
        data: item.data,
        categoryIdentifier: item.categoryIdentifier,
      });
    },
  };
  const reconciler = createTrackingNotificationReconciler(adapter);
  const first = desired({ identifier: `${TRACKING_NUDGE_PREFIX}one`, atMs: 1000 });
  const second = desired({ identifier: `${TASK_REMINDER_PREFIX}two`, atMs: 2000, data: { kind: "task-reminder" } });

  const runOne = reconciler.reconcile([first]);
  const runTwo = reconciler.reconcile([first, second]);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(calls, ["get"], "second apply waits for the first");

  firstGate.resolve();
  await Promise.all([runOne, runTwo]);
  assert.deepEqual(calls, [
    "get",
    `schedule:${TRACKING_NUDGE_PREFIX}one`,
    "get",
    `schedule:${TASK_REMINDER_PREFIX}two`,
  ]);
  assert.deepEqual([...state.keys()].sort(), [
    `${TASK_REMINDER_PREFIX}two`,
    `${TRACKING_NUDGE_PREFIX}one`,
  ]);

  calls.length = 0;
  await reconciler.reconcile([first, second]);
  assert.deepEqual(calls, ["get"], "unchanged schedule needs no writes");

  state.set("unrelated", snapshot({ identifier: "unrelated", atMs: 1 }));
  await reconciler.cancelAll();
  assert.deepEqual([...state.keys()], ["unrelated"]);
});

test("foreground behavior hides start_day and idle only while a timer runs", () => {
  assert.deepEqual(
    foregroundNotificationBehavior({ kind: "tracking", nudge: "start_day" }, true),
    { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false },
  );
  assert.deepEqual(
    foregroundNotificationBehavior({ kind: "tracking", nudge: "idle" }, true),
    { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false },
  );
  assert.equal(
    foregroundNotificationBehavior({ kind: "tracking", nudge: "long_session" }, true).shouldShowBanner,
    true,
  );
  assert.equal(
    foregroundNotificationBehavior({ kind: "task-reminder" }, true).shouldShowBanner,
    true,
  );
  assert.equal(
    foregroundNotificationBehavior({ kind: "tracking", nudge: "start_day" }, false).shouldShowBanner,
    true,
  );
});
