import assert from "node:assert/strict";
import test from "node:test";

import { getTimerWorkspaceData } from "./timer-service";

type MockSession = {
  id: string;
  task_id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  tasks?: {
    id?: string;
    title?: string;
    projects?: { name: string } | null;
  } | null;
};

/**
 * Minimal PostgREST-shaped fake for the Timer workspace read path.
 *
 * It distinguishes the workspace queries by their select shape and applies the
 * real bounds (ended_at/open overlap, started_at upper bound, id cursor), so a
 * passing test exercises the same paging and window semantics as production.
 */
function createWorkspaceSupabase(
  sessions: MockSession[],
  taskEstimates: Record<string, number | null> = {},
) {
  const counters = { windowPages: 0 };
  const taskQuery: unknown[][] = [];
  const projectId = "00000000-0000-0000-0000-000000000001";
  const goalId = "00000000-0000-0000-0000-000000000002";

  return {
    counters,
    taskQuery,
    supabase: {
      from(table: string) {
        if (table === "projects" || table === "goals") {
          return {
            select() {
              return this;
            },
            not(column: string, operator: string, value: null) {
              assert.deepEqual([column, operator, value], ["archived_at", "is", null]);
              return Promise.resolve({
                data: [{ id: table === "projects" ? projectId : goalId }],
                error: null,
              });
            },
          };
        }
        if (table === "tasks") {
          return {
            select() {
              return this;
            },
            is(column: string, value: null) {
              taskQuery.push(["is", column, value]);
              return this;
            },
            not(column: string, operator: string, value: string) {
              taskQuery.push(["not", column, operator, value]);
              return this;
            },
            or(expression: string) {
              taskQuery.push(["or", expression]);
              return this;
            },
            order(column: string, options: { ascending: boolean }) {
              taskQuery.push(["order", column, options.ascending]);
              return this;
            },
            limit(count: number) {
              taskQuery.push(["limit", count]);
              return Promise.resolve({ data: [], error: null });
            },
            in(_column: string, values: string[]) {
              return Promise.resolve({
                data: values
                  .filter((id) => taskEstimates[id] !== undefined)
                  .map((id) => ({ id, estimate_minutes: taskEstimates[id] })),
                error: null,
              });
            },
          };
        }

        assert.equal(table, "task_sessions");
        let columns = "";
        const filters = {
          endedIsNull: false,
          endedNotIsNull: false,
          startedBefore: null as string | null,
          endedGte: null as string | null,
          afterId: null as string | null,
          taskIds: null as string[] | null,
          limit: Number.POSITIVE_INFINITY,
          rangeFrom: 0,
        };

        const chain = {
          select(selected: string) {
            columns = selected;
            return chain;
          },
          is(column: string, value: null) {
            if (column === "ended_at") {
              assert.equal(value, null);
              filters.endedIsNull = true;
            }
            return chain;
          },
          not(column: string, operator: string, value: null) {
            if (column === "ended_at") {
              assert.equal(operator, "is");
              assert.equal(value, null);
              filters.endedNotIsNull = true;
            }
            return chain;
          },
          lt(column: string, value: string) {
            assert.equal(column, "started_at");
            filters.startedBefore = value;
            return chain;
          },
          or(expression: string) {
            for (const part of expression.split(",")) {
              if (part.startsWith("ended_at.gte.")) {
                filters.endedGte = part.slice("ended_at.gte.".length);
              } else {
                assert.equal(part, "ended_at.is.null");
              }
            }
            return chain;
          },
          in(column: string, values: string[]) {
            assert.equal(column, "task_id");
            filters.taskIds = values;
            return chain;
          },
          order() {
            return chain;
          },
          limit(value: number) {
            filters.limit = value;
            return chain;
          },
          gt(column: string, value: string) {
            assert.equal(column, "id");
            filters.afterId = value;
            return chain;
          },
          range(from: number, to: number) {
            filters.rangeFrom = from;
            filters.limit = to - from + 1;
            return chain;
          },
          then<TResult>(
            onFulfilled?: ((value: { data: unknown[]; error: null }) => TResult) | null,
            onRejected?: ((reason: unknown) => TResult) | null,
          ) {
            return Promise.resolve(execute()).then(onFulfilled, onRejected);
          },
        };

        function execute() {
          if (filters.endedGte !== null && filters.taskIds === null) counters.windowPages += 1;

          let rows = sessions.filter((session) => {
            if (filters.endedIsNull && session.ended_at !== null) return false;
            if (filters.endedNotIsNull && session.ended_at === null) return false;
            if (
              filters.startedBefore !== null &&
              !(Date.parse(session.started_at) < Date.parse(filters.startedBefore))
            ) {
              return false;
            }
            if (filters.endedGte !== null) {
              const overlaps =
                session.ended_at === null ||
                Date.parse(session.ended_at) >= Date.parse(filters.endedGte);
              if (!overlaps) return false;
            }
            if (filters.taskIds !== null && !filters.taskIds.includes(session.task_id)) {
              return false;
            }
            if (filters.afterId !== null && !(session.id > filters.afterId)) return false;
            return true;
          });

          if (filters.taskIds !== null) {
            rows = [...rows].sort(
              (left, right) =>
                Date.parse(left.started_at) - Date.parse(right.started_at) ||
                left.id.localeCompare(right.id),
            );
          } else if (filters.endedIsNull || filters.endedNotIsNull) {
            rows = [...rows].sort(
              (left, right) => Date.parse(right.started_at) - Date.parse(left.started_at),
            );
          } else {
            rows = [...rows].sort((left, right) => left.id.localeCompare(right.id));
          }

          const page = rows.slice(filters.rangeFrom, filters.rangeFrom + filters.limit);
          if (columns.includes("tasks(")) {
            return { data: page, error: null };
          }

          return {
            data: page.map((session) => {
              const record: Record<string, unknown> = {};
              for (const column of columns.split(",").map((value) => value.trim())) {
                record[column] = session[column as keyof MockSession] ?? null;
              }
              return record;
            }),
            error: null,
          };
        }

        return chain;
      },
    } as unknown as NonNullable<Parameters<typeof getTimerWorkspaceData>[0]>["supabase"],
  };
}

function makeSession(
  id: string,
  startedAt: string,
  endedAt: string | null,
  overrides: Partial<MockSession> = {},
): MockSession {
  const durationSeconds =
    endedAt === null
      ? null
      : Math.floor((Date.parse(endedAt) - Date.parse(startedAt)) / 1000);
  return {
    id,
    task_id: "task-1",
    started_at: startedAt,
    ended_at: endedAt,
    duration_seconds: durationSeconds,
    tasks: { id: "task-1", title: "Focus", projects: { name: "EGA House" } },
    ...overrides,
  };
}

test("Timer Today includes more than 80 sessions and every query page", async () => {
  const sessions = Array.from({ length: 501 }, (_, index) => ({
    id: String(index).padStart(4, "0"),
    task_id: "task-1",
    started_at: "2026-08-10T10:00:00Z",
    ended_at: "2026-08-10T10:00:01Z",
    duration_seconds: 1,
    tasks: { id: "task-1", title: "Focus" },
  }));
  const { supabase, counters } = createWorkspaceSupabase(sessions);
  const result = await getTimerWorkspaceData({
    supabase,
    timezone: "UTC",
    now: new Date("2026-08-10T12:00:00Z"),
  });
  assert.equal(result.todayTotalDurationSeconds, 501);
  assert.equal(result.todayTaskBreakdown[0]?.durationSeconds, 501);
  assert.equal(counters.windowPages, 2);
  // History is deliberately bounded; totals must be independent of that bound.
  assert.equal(result.sessionHistory.length, 50);
});

test("Timer This Week sum is independent of the 50-row history page", async () => {
  // 2026-08-12 is a Wednesday; the local week starts Monday 2026-08-10.
  const sessions = Array.from({ length: 60 }, (_, index) =>
    makeSession(
      String(index).padStart(4, "0"),
      `2026-08-11T09:${String(index).padStart(2, "0")}:00Z`,
      `2026-08-11T09:${String(index).padStart(2, "0")}:10Z`,
    ),
  );
  const { supabase, counters } = createWorkspaceSupabase(sessions);
  const result = await getTimerWorkspaceData({
    supabase,
    timezone: "UTC",
    now: new Date("2026-08-12T12:00:00Z"),
  });

  // History still caps at 50 rows, but the KPI reads 60 sessions × 10s.
  assert.equal(result.sessionHistory.length, 50);
  assert.equal(result.weekTotalSeconds, 600);
  assert.equal(counters.windowPages, 1);
});

test("Timer windows clip sessions that cross the week and 7-day boundaries", async () => {
  const sessions = [
    // Starts before the week, ends inside it: only 30 minutes belong to the week.
    makeSession("0001", "2026-08-09T23:30:00Z", "2026-08-10T00:30:00Z"),
    // Ends exactly at the week start: half-open window contributes zero.
    makeSession("0002", "2026-08-09T22:00:00Z", "2026-08-10T00:00:00Z"),
    // Fully inside the week.
    makeSession("0003", "2026-08-10T01:00:00Z", "2026-08-10T01:10:00Z"),
    // Local day 7 days before today: outside the 7-day window, not in the week.
    makeSession("0004", "2026-08-05T12:00:00Z", "2026-08-05T13:56:40Z"),
  ];
  const { supabase } = createWorkspaceSupabase(sessions);
  const result = await getTimerWorkspaceData({
    supabase,
    timezone: "UTC",
    now: new Date("2026-08-12T12:00:00Z"),
  });

  assert.equal(result.weekTotalSeconds, 1800 + 0 + 600);
  // 7-day window is the last 7 local dates (Aug 6–12), so the Aug 5 session is
  // excluded: (3600 + 7200 + 600) / 7.
  assert.equal(result.sevenDayAvgSeconds, Math.round((3600 + 7200 + 600) / 7));
});

test("Timer windows follow the owner timezone, not UTC", async () => {
  // 23:30 on Aug 11 in Los Angeles; the local week starts Aug 10 07:00Z.
  const sessions = [
    // Local Tuesday Aug 11: inside both windows.
    makeSession("0001", "2026-08-11T08:00:00Z", "2026-08-11T09:00:00Z"),
    // Local Sunday Aug 9 22:00: outside the local week, inside the 7-day window.
    makeSession("0002", "2026-08-10T05:00:00Z", "2026-08-10T06:00:00Z"),
    // Local Tuesday Aug 4 23:00: before the local 7-day start (Aug 5 07:00Z).
    makeSession("0003", "2026-08-05T06:00:00Z", "2026-08-05T06:30:00Z"),
  ];
  const { supabase } = createWorkspaceSupabase(sessions);
  const result = await getTimerWorkspaceData({
    supabase,
    timezone: "America/Los_Angeles",
    now: new Date("2026-08-12T06:30:00Z"),
  });

  assert.equal(result.todayTotalDurationSeconds, 3600);
  assert.equal(result.weekTotalSeconds, 3600);
  assert.equal(result.sevenDayAvgSeconds, Math.round((3600 + 3600) / 7));
});

test("Timer windows count an open session only up to the request clock", async () => {
  const sessions = [
    makeSession("0001", "2026-08-12T11:00:00Z", null),
  ];
  const { supabase } = createWorkspaceSupabase(sessions);
  const result = await getTimerWorkspaceData({
    supabase,
    timezone: "UTC",
    now: new Date("2026-08-12T12:00:00Z"),
  });

  assert.equal(result.weekTotalSeconds, 3600);
  assert.equal(result.sevenDayAvgSeconds, Math.round(3600 / 7));
  // The running session is exposed as a today interval for untracked gaps.
  assert.deepEqual(result.todaySessions, [
    { startedAt: "2026-08-12T11:00:00Z", endedAt: null },
  ]);
});

test("Timer workspace today sessions cover completed and running rows independent of history bounds", async () => {
  const sessions = [
    makeSession("0001", "2026-08-11T22:00:00Z", "2026-08-11T23:00:00Z"),
    makeSession("0002", "2026-08-12T08:00:00Z", "2026-08-12T08:30:00Z"),
    makeSession("0003", "2026-08-12T09:00:00Z", null),
  ];
  const { supabase } = createWorkspaceSupabase(sessions);
  const result = await getTimerWorkspaceData({
    supabase,
    timezone: "UTC",
    now: new Date("2026-08-12T10:00:00Z"),
  });

  assert.deepEqual(result.todaySessions, [
    { startedAt: "2026-08-12T08:00:00Z", endedAt: "2026-08-12T08:30:00Z" },
    { startedAt: "2026-08-12T09:00:00Z", endedAt: null },
  ]);
});

test("Timer workspace exposes active/focus day counts and estimates", async () => {
  // 23:00 Aug 11 → 01:00 Aug 12: one row, two local days.
  const sessions = [
    makeSession("0001", "2026-08-11T23:00:00Z", "2026-08-12T01:00:00Z"),
  ];
  const { supabase } = createWorkspaceSupabase(sessions, { "task-1": 90 });

  const result = await getTimerWorkspaceData({
    supabase,
    timezone: "UTC",
    now: new Date("2026-08-12T12:00:00Z"),
  });

  assert.equal(result.taskTotalDurations["task-1"], 7200);
  assert.equal(result.todayTaskBreakdown[0]?.durationSeconds, 3600);
  assert.deepEqual(result.taskActiveDayCounts, { "task-1": 2 });
  assert.deepEqual(result.taskEstimates, { "task-1": 90 });
});


test("Timer filters archived tasks and ancestry before taking the newest eligible rows", async () => {
  const { supabase, taskQuery } = createWorkspaceSupabase([]);
  await getTimerWorkspaceData({ supabase, now: new Date("2026-11-29T12:00:00Z") });

  assert.deepEqual(taskQuery, [
    ["is", "archived_at", null],
    ["not", "status", "in", "(done,complete,completed,canceled,cancelled,review)"],
    ["not", "project_id", "in", "(00000000-0000-0000-0000-000000000001)"],
    ["or", "goal_id.is.null,goal_id.not.in.(00000000-0000-0000-0000-000000000002)"],
    ["order", "created_at", false],
    ["order", "id", false],
    ["limit", 100],
  ]);
});
