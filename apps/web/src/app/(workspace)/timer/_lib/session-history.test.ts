import assert from "node:assert/strict";
import test from "node:test";

import {
  buildTimerTaskRollups,
  filterTimerSessionHistory,
  groupTimerSessionsByLocalDay,
  parseTimerHistoryView,
} from "./session-history";

const rows = [
  {
    id: "utc-tomorrow",
    projectName: "LIFE",
    startedAt: "2026-11-28T02:00:00.000Z",
    durationSeconds: 600,
  },
  {
    id: "today",
    projectName: "EGA House",
    startedAt: "2026-11-27T18:00:00.000Z",
    durationSeconds: 1800,
  },
  {
    id: "eight-days-ago",
    projectName: "LIFE",
    startedAt: "2026-11-20T18:00:00.000Z",
    durationSeconds: 3600,
  },
];

test("parseTimerHistoryView defaults to Today and accepts the three views", () => {
  assert.equal(parseTimerHistoryView(undefined), "today");
  assert.equal(parseTimerHistoryView("bogus"), "today");
  assert.equal(parseTimerHistoryView("today"), "today");
  assert.equal(parseTimerHistoryView("week"), "week");
  assert.equal(parseTimerHistoryView("by_task"), "by_task");
});

test("parseTimerHistoryView maps legacy #442 range links onto a view", () => {
  assert.equal(parseTimerHistoryView(undefined, "today"), "today");
  assert.equal(parseTimerHistoryView(undefined, "7d"), "week");
  assert.equal(parseTimerHistoryView(undefined, "30d"), "by_task");
  assert.equal(parseTimerHistoryView(undefined, "all"), "by_task");
  // An explicit view always wins over the legacy alias.
  assert.equal(parseTimerHistoryView("today", "30d"), "today");
});

test("the Today view window uses the owner-local calendar day", () => {
  const base = {
    project: null,
    timezone: "America/Los_Angeles",
    fromDate: "2026-11-27",
    toDate: "2026-11-27",
  };

  // 02:00Z on Nov 28 is still Nov 27 in Los Angeles.
  assert.deepEqual(
    filterTimerSessionHistory(rows, base).map((row) => row.id),
    ["utc-tomorrow", "today"],
  );

  assert.deepEqual(
    filterTimerSessionHistory(rows, { ...base, timezone: "UTC" }).map((row) => row.id),
    ["today"],
  );
});

test("the This Week window keeps inclusive start/end local dates", () => {
  const filtered = filterTimerSessionHistory(rows, {
    project: null,
    timezone: "UTC",
    fromDate: "2026-11-23",
    toDate: "2026-11-29",
  });

  assert.deepEqual(
    filtered.map((row) => row.id),
    ["utc-tomorrow", "today"],
  );
});

test("no window keeps the whole store for By Task rollups", () => {
  const filtered = filterTimerSessionHistory(rows, {
    project: null,
    timezone: "UTC",
  });

  assert.deepEqual(
    filtered.map((row) => row.id),
    ["utc-tomorrow", "today", "eight-days-ago"],
  );
});

test("project filter narrows every view by exact project name", () => {
  const filtered = filterTimerSessionHistory(rows, {
    project: "LIFE",
    timezone: "UTC",
  });

  assert.deepEqual(
    filtered.map((row) => row.id),
    ["utc-tomorrow", "eight-days-ago"],
  );
});

test("groupTimerSessionsByLocalDay preserves order and sums daily durations", () => {
  const history = [
    rows[0],
    rows[1],
    { ...rows[1], id: "same-day", durationSeconds: 90 },
    rows[2],
  ];
  const groups = groupTimerSessionsByLocalDay(history, "America/Los_Angeles");

  assert.deepEqual(
    groups.map((group) => group.date),
    ["2026-11-27", "2026-11-20"],
  );
  assert.equal(groups[0].totalSeconds, 600 + 1800 + 90);
  assert.deepEqual(
    groups[0].rows.map((row) => row.id),
    ["utc-tomorrow", "today", "same-day"],
  );
  assert.equal(groups[1].totalSeconds, 3600);
});

test("history helpers both drop sessions with an unparseable start instant", () => {
  const invalid = {
    id: "not-a-date",
    projectName: "LIFE",
    startedAt: "not-a-date",
    durationSeconds: 60,
  };
  const filter = {
    project: null,
    timezone: "UTC",
  };

  assert.deepEqual(
    filterTimerSessionHistory([invalid, ...rows], filter).map((row) => row.id),
    rows.map((row) => row.id),
  );

  const groups = groupTimerSessionsByLocalDay([invalid, ...rows], "UTC");
  assert.deepEqual(
    groups.map((group) => group.date),
    ["2026-11-28", "2026-11-27", "2026-11-20"],
  );
  assert.deepEqual(
    groups.flatMap((group) => group.rows.map((row) => row.id)),
    rows.map((row) => row.id),
  );
});

const rollupSession = (overrides: Record<string, unknown> = {}) => ({
  id: "session-1",
  taskId: "task-1",
  taskTitle: "Multi-day task",
  projectName: "EGA House",
  startedAt: "2026-11-20T22:00:00.000Z",
  endedAt: "2026-11-23T02:00:00.000Z",
  durationSeconds: 52 * 3600,
  handoffNote: null,
  ...overrides,
});

test("By Task rollups sum blocks, count sessions and span every active day", () => {
  const rollups = buildTimerTaskRollups(
    [
      rollupSession(),
      rollupSession({
        id: "session-2",
        startedAt: "2026-11-24T09:00:00.000Z",
        endedAt: "2026-11-24T10:00:00.000Z",
        durationSeconds: 3600,
      }),
    ],
    "UTC",
  );

  assert.equal(rollups.length, 1);
  assert.equal(rollups[0].totalSeconds, 52 * 3600 + 3600);
  assert.equal(rollups[0].sessionCount, 2);
  // Nov 20 → Nov 23 is four calendar days even though it is one session row.
  assert.equal(rollups[0].dayCount, 5);
  assert.equal(rollups[0].firstDate, "2026-11-20");
  assert.equal(rollups[0].lastDate, "2026-11-24");
  assert.deepEqual(
    rollups[0].rows.map((row) => row.id),
    ["session-1", "session-2"],
  );
});

test("a split multi-day block reports the same day span as the unsplit row", () => {
  const unsplit = buildTimerTaskRollups([rollupSession()], "UTC");
  const split = buildTimerTaskRollups(
    [
      rollupSession({
        id: "split-0",
        endedAt: "2026-11-21T00:00:00.000Z",
        durationSeconds: 2 * 3600,
      }),
      rollupSession({
        id: "split-1",
        startedAt: "2026-11-21T00:00:00.000Z",
        endedAt: "2026-11-22T00:00:00.000Z",
        durationSeconds: 24 * 3600,
      }),
      rollupSession({
        id: "split-2",
        startedAt: "2026-11-22T00:00:00.000Z",
        endedAt: "2026-11-23T00:00:00.000Z",
        durationSeconds: 24 * 3600,
      }),
      rollupSession({
        id: "split-3",
        startedAt: "2026-11-23T00:00:00.000Z",
        endedAt: "2026-11-23T02:00:00.000Z",
        durationSeconds: 2 * 3600,
      }),
    ],
    "UTC",
  );

  assert.equal(unsplit[0].dayCount, 4);
  assert.equal(split[0].dayCount, 4);
  assert.equal(unsplit[0].totalSeconds, split[0].totalSeconds);
  assert.equal(split[0].sessionCount, 4);
});

test("By Task rollups keep the newest non-empty handoff note and sort by total", () => {
  const rollups = buildTimerTaskRollups(
    [
      rollupSession({
        id: "older-note",
        endedAt: "2026-11-21T00:00:00.000Z",
        durationSeconds: 3600,
        handoffNote: "Older note",
      }),
      rollupSession({
        id: "newest-note",
        endedAt: "2026-11-23T02:00:00.000Z",
        durationSeconds: 3600,
        handoffNote: "Newest note",
      }),
      rollupSession({
        id: "no-note",
        endedAt: "2026-11-23T03:00:00.000Z",
        durationSeconds: 3600,
        handoffNote: null,
      }),
      rollupSession({
        id: "other-task",
        taskId: "task-2",
        taskTitle: "Bigger task",
        durationSeconds: 10 * 3600,
      }),
    ],
    "UTC",
  );

  assert.deepEqual(
    rollups.map((rollup) => rollup.taskId),
    ["task-2", "task-1"],
  );
  assert.equal(rollups[1].latestHandoffNote, "Newest note");
  assert.equal(rollups[0].latestHandoffNote, null);
});

test("By Task rollups drop rows with an unparseable start", () => {
  const rollups = buildTimerTaskRollups(
    [rollupSession({ startedAt: "not-a-date", endedAt: null })],
    "UTC",
  );

  assert.deepEqual(rollups, []);
});
