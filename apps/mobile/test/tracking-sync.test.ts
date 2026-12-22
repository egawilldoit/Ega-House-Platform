import assert from "node:assert/strict";
import test from "node:test";

import type {
  MobileTaskListResponse,
  MobileTaskListItem,
  TimerSessionItem,
  TimerSessionListResponse,
  TimerWorkspaceState,
} from "@ega/contracts/mobile";
import {
  DEFAULT_WORK_SCHEDULE,
  getTrackingDay,
  planTrackingNudges,
} from "@ega/domain/tracking";

import {
  createSingleFlightSync,
  createTrackingSyncRunner,
  latestEndedAtToday,
  type TrackingSyncDependencies,
} from "../src/background/trackingSync";
import type { TrackingSettings } from "../src/features/tracking/settings";
import {
  TASK_REMINDER_PREFIX,
  TRACKING_NUDGE_PREFIX,
  buildTrackingNotifications,
  type DesiredNotification,
} from "../src/features/notifications/trackingNotifications";

const NOW = new Date("2026-12-07T12:01:00.000Z");
const TIMEZONE = "UTC";

function workspace(active: boolean): TimerWorkspaceState {
  return {
    activeSession: active
      ? {
          sessionId: "session-1",
          taskId: "task-1",
          startedAt: "2026-12-07T10:00:00.000Z",
          elapsedLabel: "2h",
          taskTitle: "Write plan",
        }
      : null,
    summary: {
      trackedTodaySeconds: 0,
      trackedTodayLabel: "0m",
      trackedTotalSeconds: 0,
      trackedTotalLabel: "0m",
      sessionsTodayCount: 0,
      longestSessionSeconds: 0,
      longestSessionLabel: "0m",
      longestSessionTaskTitle: null,
    },
  };
}

function session(id: string, startedAt: string, endedAt: string | null): TimerSessionItem {
  return {
    id,
    taskId: "task-1",
    taskTitle: "Write plan",
    projectName: "EGA",
    startedAt,
    endedAt,
  };
}

function sessions(items: TimerSessionItem[]): TimerSessionListResponse {
  return { sessions: items };
}

function taskWithReminder(): MobileTaskListItem {
  return {
    id: "task-1",
    title: "Write plan",
    description: null,
    blockedReason: null,
    status: "todo",
    priority: "medium",
    dueDate: null,
    plannedForDate: null,
    archivedAt: null,
    estimateMinutes: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
    focusRank: null,
    trackedDurationSeconds: 0,
    project: { id: "project-1", name: "EGA", slug: "ega" },
    goal: null,
    reminders: [
      {
        id: "reminder-1",
        taskId: "task-1",
        remindAt: "2026-12-07T13:00:00.000Z",
        channel: "email",
        deliveryMode: "email",
        status: "pending",
        sentAt: null,
        failureReason: null,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
    ],
    recurrence: null,
  };
}

function taskList(tasks: MobileTaskListItem[]): MobileTaskListResponse {
  return {
    ok: true,
    tasks,
    counters: {
      total: tasks.length,
      byStatus: { todo: tasks.length, in_progress: 0, review: 0, done: 0, blocked: 0, canceled: 0 },
      byPriority: { low: 0, medium: tasks.length, high: 0, urgent: 0 },
      pinned: 0,
      overdue: 0,
      dueToday: 0,
    },
    filters: {
      status: null,
      projectId: null,
      goalId: null,
      priority: null,
      due: "all",
      sort: "updated_desc",
      plannedForDate: null,
      includeArchived: false,
      limit: 200,
    },
    projects: [],
    goals: [],
  };
}

function settings(overrides: Partial<TrackingSettings> = {}): TrackingSettings {
  return {
    enabled: true,
    schedule: DEFAULT_WORK_SCHEDULE,
    mutedDate: null,
    ...overrides,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeDeps(overrides: Partial<TrackingSyncDependencies> = {}) {
  const applied: Array<{ desired: readonly DesiredNotification[]; managedPrefixes: readonly string[] }> = [];
  let cancelledAll = 0;
  let cachedWorkspace: TimerWorkspaceState | null = null;
  const reconciled: TimerWorkspaceState[] = [];
  const widgetWorkspaces: TimerWorkspaceState[] = [];

  const base: TrackingSyncDependencies = {
    getAccessToken: async () => "token",
    now: () => NOW,
    getTimezone: () => TIMEZONE,
    getSettings: async () => settings(),
    getWorkspace: async () => workspace(false),
    getSessions: async () => sessions([]),
    getActiveTasks: async () => taskList([]),
    setWorkspaceCache: (value) => {
      cachedWorkspace = value;
    },
    reconcileTimer: async (value) => {
      reconciled.push(value);
    },
    updateWidget: async (value) => {
      widgetWorkspaces.push(value);
    },
    applyNotifications: async (desired, options) => {
      applied.push({ desired, managedPrefixes: options.managedPrefixes });
    },
    cancelAllNotifications: async () => {
      cancelledAll += 1;
    },
  };

  return {
    deps: { ...base, ...overrides },
    applied,
    reconciled,
    widgetWorkspaces,
    get cancelledAll() {
      return cancelledAll;
    },
    get cachedWorkspace() {
      return cachedWorkspace;
    },
  };
}

test("signed out cancels all owned notifications and makes no requests", async () => {
  const harness = makeDeps({
    getAccessToken: async () => null,
    getSettings: async () => assert.fail("must not request settings signed out"),
    getWorkspace: async () => assert.fail("must not request workspace signed out"),
    getSessions: async () => assert.fail("must not request sessions signed out"),
    getActiveTasks: async () => assert.fail("must not request tasks signed out"),
  });

  await createTrackingSyncRunner(harness.deps)();

  assert.equal(harness.cancelledAll, 1);
  assert.equal(harness.applied.length, 0);
});

test("network failure leaves existing scheduled notifications untouched", async () => {
  const harness = makeDeps({
    getWorkspace: async () => {
      throw new Error("offline");
    },
    getSessions: async () => {
      throw new Error("offline");
    },
    getActiveTasks: async () => {
      throw new Error("offline");
    },
  });

  await createTrackingSyncRunner(harness.deps)();

  assert.equal(harness.applied.length, 0);
  assert.equal(harness.cancelledAll, 0);
  assert.equal(harness.cachedWorkspace, null);
  assert.equal(harness.reconciled.length, 0);
});

test("timer request failure with tasks success updates only task reminders", async () => {
  const harness = makeDeps({
    getWorkspace: async () => {
      throw new Error("offline");
    },
    getSessions: async () => {
      throw new Error("offline");
    },
    getActiveTasks: async () => taskList([taskWithReminder()]),
  });

  await createTrackingSyncRunner(harness.deps)();

  assert.equal(harness.applied.length, 1);
  assert.deepEqual(harness.applied[0]?.managedPrefixes, [TASK_REMINDER_PREFIX]);
  assert.deepEqual(
    harness.applied[0]?.desired.map((item) => item.identifier),
    [`${TASK_REMINDER_PREFIX}reminder-1`],
  );
});

test("disabled tracking schedules no nudges but still task reminders", async () => {
  const harness = makeDeps({
    getSettings: async () => settings({ enabled: false }),
    getWorkspace: async () => {
      throw new Error("offline");
    },
    getSessions: async () => {
      throw new Error("offline");
    },
    getActiveTasks: async () => taskList([taskWithReminder()]),
  });

  await createTrackingSyncRunner(harness.deps)();

  assert.equal(harness.applied.length, 1);
  assert.deepEqual(harness.applied[0]?.managedPrefixes, [
    TRACKING_NUDGE_PREFIX,
    TASK_REMINDER_PREFIX,
  ]);
  assert.deepEqual(
    harness.applied[0]?.desired.map((item) => item.identifier),
    [`${TASK_REMINDER_PREFIX}reminder-1`],
  );
});

test("successful sync caches the workspace, reconciles the timer and plans nudges from today's last stop", async () => {
  const day = getTrackingDay(NOW, TIMEZONE);
  const todaySessions = sessions([
    session("old", "2026-12-07T09:05:00.000Z", "2026-12-07T09:30:00.000Z"),
    session("last", "2026-12-07T10:00:00.000Z", "2026-12-07T10:30:00.000Z"),
  ]);
  const activeWorkspace = workspace(false);
  const harness = makeDeps({
    getSettings: async () => settings(),
    getWorkspace: async () => activeWorkspace,
    getSessions: async (fromIso, toIso) => {
      assert.equal(fromIso, day.startIso);
      assert.equal(toIso, day.endIso);
      return todaySessions;
    },
    getActiveTasks: async () => taskList([taskWithReminder()]),
  });

  await createTrackingSyncRunner(harness.deps)();

  assert.equal(harness.cachedWorkspace, activeWorkspace);
  assert.deepEqual(harness.reconciled, [activeWorkspace]);
  assert.equal(harness.applied.length, 1);
  assert.deepEqual(harness.applied[0]?.managedPrefixes, [
    TRACKING_NUDGE_PREFIX,
    TASK_REMINDER_PREFIX,
  ]);

  const nudges = planTrackingNudges({
    now: NOW,
    timezone: TIMEZONE,
    schedule: DEFAULT_WORK_SCHEDULE,
    activeStartedAt: null,
    lastStoppedAt: "2026-12-07T10:30:00.000Z",
    mutedDate: null,
  });
  const expected = buildTrackingNotifications({
    nowMs: NOW.getTime(),
    nudges,
    taskReminders: [
      {
        reminderId: "reminder-1",
        taskId: "task-1",
        taskTitle: "Write plan",
        remindAt: "2026-12-07T13:00:00.000Z",
      },
    ],
  });
  assert.deepEqual(harness.applied[0]?.desired, expected);

  const latestStop = latestEndedAtToday(todaySessions.sessions, day);
  assert.equal(latestStop, "2026-12-07T10:30:00.000Z");
});

test("latestEndedAtToday keeps only completed sessions inside the local day window", () => {
  const day = {
    startIso: "2026-12-07T00:00:00.000Z",
    endIso: "2026-12-08T00:00:00.000Z",
  };
  assert.equal(
    latestEndedAtToday(
      [
        session("running", "2026-12-07T10:00:00.000Z", null),
        session("yesterday", "2026-12-06T23:00:00.000Z", "2026-12-06T23:30:00.000Z"),
        session("morning", "2026-12-07T09:00:00.000Z", "2026-12-07T10:00:00.000Z"),
        session("evening", "2026-12-07T17:00:00.000Z", "2026-12-07T18:00:00.000Z"),
        session("boundary", "2026-12-07T23:30:00.000Z", "2026-12-08T00:00:00.000Z"),
      ],
      day,
    ),
    "2026-12-07T18:00:00.000Z",
  );
  assert.equal(latestEndedAtToday([], day), null);
});

test("single-flight runs exactly one queued rerun and coalesces concurrent callers", async () => {
  let runs = 0;
  const gates = [deferred(), deferred(), deferred()];
  const sync = createSingleFlightSync(async () => {
    const gate = gates[runs];
    runs += 1;
    await gate.promise;
  });

  const first = sync();
  await Promise.resolve();
  assert.equal(runs, 1);

  const second = sync();
  const third = sync();
  assert.equal(second, third, "callers while running share one queued run");

  gates[0]?.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runs, 2);

  gates[1]?.resolve();
  await Promise.all([first, second, third]);
  assert.equal(runs, 2);

  const fourth = sync();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runs, 3);
  gates[2]?.resolve();
  await fourth;
});

test("sync refreshes the widget only when timer and tasks both loaded", async () => {
  const idle = workspace(false);
  const loaded = makeDeps({ getWorkspace: async () => idle });
  await createTrackingSyncRunner(loaded.deps)();
  assert.deepEqual(loaded.widgetWorkspaces, [idle]);

  const noTasks = makeDeps({
    getActiveTasks: async () => {
      throw new Error("offline");
    },
  });
  await createTrackingSyncRunner(noTasks.deps)();
  assert.equal(noTasks.widgetWorkspaces.length, 0);
});

test("a widget failure does not stop reminders from being planned", async () => {
  const harness = makeDeps({
    updateWidget: async () => {
      throw new Error("no widget");
    },
  });
  await createTrackingSyncRunner(harness.deps)();
  assert.equal(harness.applied.length, 1);
});
