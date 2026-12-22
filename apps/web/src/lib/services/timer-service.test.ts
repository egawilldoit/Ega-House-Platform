import assert from "node:assert/strict";
import test from "node:test";

import {
  createManualSession,
  calculateTimerAggregates,
  deleteTimerSession,
  getActiveTimerSession,
  getLatestStoppedSessionSummary,
  getLatestTaskHandoffNote,
  getTimerHistorySessions,
  INVALID_STARTED_EARLIER_MESSAGE,
  MANUAL_SESSION_FUTURE_TOLERANCE_SECONDS,
  OVERLAPPING_START_TIME_MESSAGE,
  parseStartedEarlierOffsetMinutes,
  saveTimerSessionHandoffNote,
  startTimerForTask,
  stopTimerSession,
  TIMER_HANDOFF_NOTE_MAX_LENGTH,
  validateManualTimerSessionInput,
  validateTimerSessionTimestampUpdateInput,
} from "./timer-service";
import { calculateExecutionEvidenceForWindow } from "./execution-evidence-service";
import { buildTimerSessionDaySegments } from "@/lib/timer-domain";

test("validates and normalizes timer session timestamp updates", () => {
  const result = validateTimerSessionTimestampUpdateInput({
    sessionId: "session-1",
    startedAt: "2026-04-21T09:00:00Z",
    endedAt: "2026-04-21T10:30:00Z",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(result.data?.sessionId, "session-1");
  assert.equal(result.data?.startedAtIso, "2026-04-21T09:00:00.000Z");
  assert.equal(result.data?.endedAtIso, "2026-04-21T10:30:00.000Z");
  assert.equal(result.data?.durationSeconds, 5400);
});

test("rejects timestamps without explicit timezone", () => {
  const result = validateTimerSessionTimestampUpdateInput({
    sessionId: "session-1",
    startedAt: "2026-04-21T09:00:00",
    endedAt: "2026-04-21T10:30:00Z",
  });

  assert.equal(
    result.errorMessage,
    "Start timestamp must be a valid ISO value with timezone, for example 2026-04-21T10:15:00Z.",
  );
});

test("rejects ended_at values before started_at", () => {
  const result = validateTimerSessionTimestampUpdateInput({
    sessionId: "session-1",
    startedAt: "2026-04-21T11:00:00Z",
    endedAt: "2026-04-21T10:59:59Z",
  });

  assert.equal(result.errorMessage, "End timestamp must be after the start timestamp.");
});

test("requires a session id", () => {
  const result = validateTimerSessionTimestampUpdateInput({
    sessionId: "   ",
    startedAt: "2026-04-21T11:00:00Z",
    endedAt: "2026-04-21T12:00:00Z",
  });

  assert.equal(result.errorMessage, "Session update request is invalid.");
});

test("corrected session on today updates today total and tracked total", () => {
  const baseline = calculateTimerAggregates(
    [
      {
        task_id: "task-1",
        started_at: "2026-04-21T09:00:00.000Z",
        ended_at: "2026-04-21T09:20:00.000Z",
        duration_seconds: 1200,
        tasks: { title: "Fix timer" },
      },
    ],
    {
      nowIso: "2026-04-21T12:00:00.000Z",
      todayWindow: {
        startIso: "2026-04-21T00:00:00.000Z",
        endIso: "2026-04-21T12:00:00.000Z",
      },
    },
  );

  const corrected = calculateTimerAggregates(
    [
      {
        task_id: "task-1",
        started_at: "2026-04-21T09:00:00.000Z",
        ended_at: "2026-04-21T10:28:00.000Z",
        duration_seconds: 1200,
        tasks: { title: "Fix timer" },
      },
    ],
    {
      nowIso: "2026-04-21T12:00:00.000Z",
      todayWindow: {
        startIso: "2026-04-21T00:00:00.000Z",
        endIso: "2026-04-21T12:00:00.000Z",
      },
    },
  );

  assert.equal(baseline.todayTotalDurationSeconds, 1200);
  assert.equal(corrected.todayTotalDurationSeconds, 5280);
  assert.equal(corrected.trackedTotalSeconds, 5280);
});

test("corrected session outside today does not change today total", () => {
  const aggregates = calculateTimerAggregates(
    [
      {
        task_id: "task-1",
        started_at: "2026-04-20T09:00:00.000Z",
        ended_at: "2026-04-20T10:28:00.000Z",
        duration_seconds: 1200,
        tasks: { title: "Fix timer" },
      },
    ],
    {
      nowIso: "2026-04-21T12:00:00.000Z",
      todayWindow: {
        startIso: "2026-04-21T00:00:00.000Z",
        endIso: "2026-04-21T12:00:00.000Z",
      },
    },
  );

  assert.equal(aggregates.todayTotalDurationSeconds, 0);
  assert.equal(aggregates.trackedTotalSeconds, 5280);
});

test("longest session updates when correction makes a session longest", () => {
  const aggregates = calculateTimerAggregates(
    [
      {
        task_id: "task-short",
        started_at: "2026-04-21T07:00:00.000Z",
        ended_at: "2026-04-21T07:30:00.000Z",
        duration_seconds: 1800,
        tasks: { title: "Short" },
      },
      {
        task_id: "task-corrected",
        started_at: "2026-04-21T08:00:00.000Z",
        ended_at: "2026-04-21T09:28:00.000Z",
        duration_seconds: 1200,
        tasks: { title: "Corrected" },
      },
    ],
    {
      nowIso: "2026-04-21T12:00:00.000Z",
      todayWindow: {
        startIso: "2026-04-21T00:00:00.000Z",
        endIso: "2026-04-21T12:00:00.000Z",
      },
    },
  );

  assert.equal(aggregates.longestSessionSeconds, 5280);
  assert.equal(aggregates.longestSessionTaskTitle, "Corrected");
});

test("today bucket counts overlap within the local-day window after correction", () => {
  const aggregates = calculateTimerAggregates(
    [
      {
        task_id: "task-1",
        started_at: "2026-04-20T23:30:00.000Z",
        ended_at: "2026-04-21T01:00:00.000Z",
        duration_seconds: 1200,
        tasks: { title: "Cross-day" },
      },
    ],
    {
      nowIso: "2026-04-21T12:00:00.000Z",
      todayWindow: {
        startIso: "2026-04-21T00:00:00.000Z",
        endIso: "2026-04-21T12:00:00.000Z",
      },
    },
  );

  assert.equal(aggregates.todayTotalDurationSeconds, 3600);
  assert.equal(aggregates.sessionsTodayCount, 1);
});

test("aggregate helper uses corrected timestamps over stale duration field", () => {
  const aggregates = calculateTimerAggregates(
    [
      {
        task_id: "task-1",
        started_at: "2026-04-21T09:00:00.000Z",
        ended_at: "2026-04-21T10:28:00.000Z",
        duration_seconds: 1200,
        tasks: { title: "Fix timer" },
      },
    ],
    {
      nowIso: "2026-04-21T12:00:00.000Z",
      todayWindow: {
        startIso: "2026-04-21T00:00:00.000Z",
        endIso: "2026-04-21T12:00:00.000Z",
      },
    },
  );

  assert.equal(aggregates.trackedTotalSeconds, 5280);
  assert.equal(aggregates.todayTotalDurationSeconds, 5280);
});

test("manual completed sessions contribute to timer totals and today distribution", () => {
  const aggregates = calculateTimerAggregates(
    [
      {
        task_id: "task-manual",
        started_at: "2026-04-21T08:15:00.000Z",
        ended_at: "2026-04-21T09:45:00.000Z",
        duration_seconds: 5400,
        tasks: { title: "Backfilled task" },
      },
    ],
    {
      nowIso: "2026-04-21T12:00:00.000Z",
      todayWindow: {
        startIso: "2026-04-21T00:00:00.000Z",
        endIso: "2026-04-21T12:00:00.000Z",
      },
    },
  );

  assert.equal(aggregates.trackedTotalSeconds, 5400);
  assert.equal(aggregates.trackedTodaySeconds, 5400);
  assert.equal(aggregates.todayTotalDurationSeconds, 5400);
  assert.deepEqual(aggregates.todayTaskBreakdown, [
    {
      taskId: "task-manual",
      taskTitle: "Backfilled task",
      durationSeconds: 5400,
    },
  ]);
  assert.equal(aggregates.sessionsTodayCount, 1);
});

test("aggregates keep corrected completed sessions fixed across later now values", () => {
  const completedSession = {
    task_id: "task-corrected",
    started_at: "2026-04-21T09:00:00.000Z",
    ended_at: "2026-04-21T10:28:00.000Z",
    duration_seconds: 1200,
    tasks: { title: "Corrected" },
  };

  const atNoon = calculateTimerAggregates([completedSession], {
    nowIso: "2026-04-21T12:00:00.000Z",
    todayWindow: {
      startIso: "2026-04-21T00:00:00.000Z",
      endIso: "2026-04-21T12:00:00.000Z",
    },
  });

  const laterNow = calculateTimerAggregates([completedSession], {
    nowIso: "2026-04-21T15:00:00.000Z",
    todayWindow: {
      startIso: "2026-04-21T00:00:00.000Z",
      endIso: "2026-04-21T15:00:00.000Z",
    },
  });

  assert.equal(atNoon.trackedTotalSeconds, 5280);
  assert.equal(laterNow.trackedTotalSeconds, 5280);
  assert.equal(atNoon.todayTotalDurationSeconds, 5280);
  assert.equal(laterNow.todayTotalDurationSeconds, 5280);
});

test("aggregates let active sessions grow across later now values", () => {
  const activeSession = {
    task_id: "task-active",
    started_at: "2026-04-21T09:00:00.000Z",
    ended_at: null,
    duration_seconds: null,
    tasks: { title: "Active" },
  };

  const atNoon = calculateTimerAggregates([activeSession], {
    nowIso: "2026-04-21T12:00:00.000Z",
    todayWindow: {
      startIso: "2026-04-21T00:00:00.000Z",
      endIso: "2026-04-21T12:00:00.000Z",
    },
  });

  const laterNow = calculateTimerAggregates([activeSession], {
    nowIso: "2026-04-21T12:15:00.000Z",
    todayWindow: {
      startIso: "2026-04-21T00:00:00.000Z",
      endIso: "2026-04-21T12:15:00.000Z",
    },
  });

  assert.equal(atNoon.trackedTotalSeconds, 10800);
  assert.equal(laterNow.trackedTotalSeconds, 11700);
  assert.equal(atNoon.todayTotalDurationSeconds, 10800);
  assert.equal(laterNow.todayTotalDurationSeconds, 11700);
});

type MockTimerSession = {
  id: string;
  task_id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  updated_at?: string | null;
  owner_user_id?: string | null;
  tasks?: {
    title?: string | null;
    status?: string | null;
    priority?: string | null;
    goals?: { title: string | null } | null;
    projects?: { name: string | null; slug: string | null } | null;
  } | null;
};

function createTimerServiceSupabaseMock(
  sessions: MockTimerSession[],
  hooks: {
    beforeFinalize?: (session: MockTimerSession) => void;
    authUser?: { id: string } | null;
    authError?: { message: string } | null;
    /** Simulates the multi-row split insert failing. */
    insertError?: { code: string; message: string } | null;
    /** Simulates the compensating delete failing. */
    deleteError?: { code: string; message: string } | null;
  } = {},
) {
  const authUser = hooks.authUser === undefined ? { id: "owner-a" } : hooks.authUser;
  const fromCalls: string[] = [];
  let insertedCount = 0;
  // Fixtures written before the owner predicate implicitly belong to the mock
  // auth user; an explicit null still means an unowned row.
  const sessionOwnerId = (session: MockTimerSession) =>
    session.owner_user_id === undefined
      ? (authUser?.id ?? "owner-a")
      : session.owner_user_id;

  function createSelectQuery(columns: string) {
    const filters = {
      endedAtIsNull: false,
      id: null as string | null,
      ownerUserId: null as string | null,
    };

    const execute = async () => {
      let data = [...sessions];

      if (filters.id) {
        data = data.filter((session) => session.id === filters.id);
      }

      if (filters.endedAtIsNull) {
        data = data.filter((session) => session.ended_at === null);
      }

      if (filters.ownerUserId) {
        data = data.filter(
          (session) => sessionOwnerId(session) === filters.ownerUserId,
        );
      }

      data.sort(
        (left, right) =>
          new Date(right.started_at).getTime() - new Date(left.started_at).getTime(),
      );

      return {
        data: data.map((session) => {
          if (columns.includes("tasks(")) {
            return session;
          }

          const record: Record<string, unknown> = {};
          for (const column of columns.split(",").map((value) => value.trim())) {
            record[column] = session[column as keyof MockTimerSession] ?? null;
          }
          return record;
        }),
        error: null,
      };
    };

    const query = {
      is(column: string, value: null) {
        assert.equal(column, "ended_at");
        assert.equal(value, null);
        filters.endedAtIsNull = true;
        return this;
      },
      eq(column: string, value: string) {
        if (column === "id") {
          filters.id = value;
          return this;
        }
        assert.equal(column, "owner_user_id");
        filters.ownerUserId = value;
        return this;
      },
      not() {
        throw new Error(
          "stop lookup must use an explicit owner_user_id predicate, not a null check",
        );
      },
      order(column: string) {
        assert.equal(column, "started_at");
        return this;
      },
      limit() {
        return this;
      },
      async maybeSingle() {
        const result = await execute();
        return {
          data: result.data[0] ?? null,
          error: result.error,
        };
      },
    };

    const awaitable = Promise.resolve().then(() => execute());
    return Object.assign(awaitable, query);
  }

  return {
    supabase: {
      auth: {
        getUser: async () => {
          if (hooks.authError) {
            return { data: { user: null }, error: hooks.authError };
          }
          return { data: { user: authUser }, error: null };
        },
      },
      from(table: string) {
        assert.equal(table, "task_sessions");
        fromCalls.push(table);

        return {
          select(columns: string) {
            return createSelectQuery(columns);
          },
          insert(payload: Record<string, unknown> | Array<Record<string, unknown>>) {
            const rows = Array.isArray(payload) ? payload : [payload];
            if (hooks.insertError) {
              return {
                select: async () => ({ data: null, error: hooks.insertError }),
              };
            }
            const inserted = rows.map((row) => {
              insertedCount += 1;
              const session = {
                ...row,
                id: String(row.id ?? `inserted-${insertedCount}`),
              } as MockTimerSession;
              sessions.push(session);
              return session;
            });
            return {
              select: async () => ({
                data: inserted.map((session) => ({
                  id: session.id,
                  started_at: session.started_at,
                })),
                error: null,
              }),
            };
          },
          delete() {
            const state = {
              ids: [] as string[],
              ownerUserId: null as string | null,
            };
            const execute = () => {
              if (hooks.deleteError) {
                return { data: null, error: hooks.deleteError };
              }
              const removed = sessions.filter(
                (session) =>
                  state.ids.includes(session.id) &&
                  (!state.ownerUserId || sessionOwnerId(session) === state.ownerUserId),
              );
              for (const session of removed) {
                sessions.splice(sessions.indexOf(session), 1);
              }
              return {
                data: removed.map((session) => ({ id: session.id })),
                error: null,
              };
            };
            const query = {
              in(column: string, values: string[]) {
                assert.equal(column, "id");
                state.ids = values;
                return query;
              },
              eq(column: string, value: string) {
                assert.equal(column, "owner_user_id");
                state.ownerUserId = value;
                return query;
              },
              then<TResult>(
                onFulfilled?: ((value: unknown) => TResult) | null,
                onRejected?: ((reason: unknown) => TResult) | null,
              ) {
                return Promise.resolve(execute()).then(onFulfilled, onRejected);
              },
            };
            return query;
          },
          update(payload: Record<string, unknown>) {
            const state = {
              id: null as string | null,
              ownerUserId: null as string | null,
              requireOpen: false,
            };

            return {
              eq(column: string, value: string) {
                if (column === "id") {
                  state.id = value;
                  return this;
                }
                assert.equal(column, "owner_user_id");
                state.ownerUserId = value;
                return this;
              },
              is(column: string, value: null) {
                assert.equal(column, "ended_at");
                assert.equal(value, null);
                state.requireOpen = true;
                return this;
              },
              select(columns: string) {
                assert.equal(columns, "id");
                return {
                  maybeSingle: async () => {
                    const session = sessions.find((item) => item.id === state.id);
                    if (!session) {
                      return { data: null, error: null };
                    }
                    if (
                      state.ownerUserId &&
                      sessionOwnerId(session) !== state.ownerUserId
                    ) {
                      return { data: null, error: null };
                    }
                    hooks.beforeFinalize?.(session);
                    if (state.requireOpen && session.ended_at !== null) {
                      return { data: null, error: null };
                    }

                    session.ended_at = String(payload.ended_at ?? null);
                    session.duration_seconds = Number(payload.duration_seconds ?? 0);
                    session.updated_at = String(payload.updated_at ?? null);

                    return { data: { id: session.id }, error: null };
                  },
                };
              },
            };
          },
        };
      },
    } as never,
    sessions,
    fromCalls,
  };
}

test("stopTimerSession sets ended_at and finalizes duration_seconds", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-open",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  ]);

  const result = await stopTimerSession({
    sessionId: "session-open",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(result.stoppedTaskId, "task-1");
  assert.equal(result.outcome, "stopped");
  assert.equal(mock.sessions[0]?.ended_at, "2026-04-21T10:00:00.000Z");
  assert.equal(mock.sessions[0]?.duration_seconds, 1800);
});

test("stopTimerSession rejects a missing or blank session id without reading or writing", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-a",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  ]);

  const missing = await stopTimerSession({
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });
  const blank = await stopTimerSession({
    sessionId: "   ",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  assert.equal(missing.errorMessage, "A timer session id is required to stop the timer.");
  assert.equal(blank.errorMessage, "A timer session id is required to stop the timer.");
  assert.equal(missing.stoppedTaskId, null);
  assert.equal(mock.sessions[0]?.ended_at, null);
});

test("stopTimerSession acknowledges an already-stopped session without changing its timing", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-ended",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: "2026-04-21T10:00:00.000Z",
      duration_seconds: 1800,
    },
  ]);

  const result = await stopTimerSession({
    sessionId: "session-ended",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:30:00.000Z",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(result.stoppedTaskId, "task-1");
  assert.equal(result.outcome, "already_stopped");
  assert.equal(mock.sessions[0]?.ended_at, "2026-04-21T10:00:00.000Z");
  assert.equal(mock.sessions[0]?.duration_seconds, 1800);
});

test("stopTimerSession acknowledges a concurrent finalize that won the race", async () => {
  const mock = createTimerServiceSupabaseMock(
    [
      {
        id: "session-racy",
        task_id: "task-1",
        started_at: "2026-04-21T09:30:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
    ],
    {
      beforeFinalize: (session) => {
        session.ended_at = "2026-04-21T10:00:00.000Z";
        session.duration_seconds = 1800;
      },
    },
  );

  const result = await stopTimerSession({
    sessionId: "session-racy",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:30:00.000Z",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(result.outcome, "already_stopped");
  assert.equal(result.stoppedTaskId, "task-1");
  assert.equal(mock.sessions[0]?.ended_at, "2026-04-21T10:00:00.000Z");
  assert.equal(mock.sessions[0]?.duration_seconds, 1800);
});

test("stopTimerSession with an id never ends a different newer open session", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-old",
      task_id: "task-1",
      started_at: "2026-04-21T08:00:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
    {
      id: "session-new",
      task_id: "task-2",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  ]);

  const result = await stopTimerSession({
    sessionId: "session-old",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(result.outcome, "stopped");
  assert.equal(result.stoppedTaskId, "task-1");
  assert.equal(mock.sessions.find((session) => session.id === "session-old")?.ended_at, "2026-04-21T10:00:00.000Z");
  assert.equal(mock.sessions.find((session) => session.id === "session-new")?.ended_at, null);
});

test("stopTimerSession rejects an owner-null row as not found", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-unowned",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: null,
      duration_seconds: null,
      owner_user_id: null,
    },
  ]);

  const result = await stopTimerSession({
    sessionId: "session-unowned",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  assert.equal(result.errorMessage, "No running timer session matches this request.");
  assert.equal(result.stoppedTaskId, null);
  assert.equal(result.outcome, null);
  assert.equal(mock.sessions[0]?.ended_at, null);
});

test("stopTimerSession never leaks a foreign owner's ended or open session", async () => {
  const mock = createTimerServiceSupabaseMock(
    [
      {
        id: "session-a-open",
        task_id: "task-a",
        started_at: "2026-04-21T09:30:00.000Z",
        ended_at: null,
        duration_seconds: null,
        owner_user_id: "owner-a",
      },
      {
        id: "session-b-ended",
        task_id: "task-b",
        started_at: "2026-04-21T09:00:00.000Z",
        ended_at: "2026-04-21T09:30:00.000Z",
        duration_seconds: 1800,
        owner_user_id: "owner-b",
      },
      {
        id: "session-b-open",
        task_id: "task-b",
        started_at: "2026-04-21T09:45:00.000Z",
        ended_at: null,
        duration_seconds: null,
        owner_user_id: "owner-b",
      },
    ],
    { authUser: { id: "owner-a" } },
  );

  // A foreign ended row must look exactly like an unknown id: no already_stopped
  // acknowledgement and no task id leak.
  const foreignEnded = await stopTimerSession({
    sessionId: "session-b-ended",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });
  assert.equal(foreignEnded.errorMessage, "No running timer session matches this request.");
  assert.equal(foreignEnded.stoppedTaskId, null);
  assert.equal(foreignEnded.outcome, null);

  // A foreign open row must not be finalized by owner A's stop either.
  const foreignOpen = await stopTimerSession({
    sessionId: "session-b-open",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });
  assert.equal(foreignOpen.errorMessage, "No running timer session matches this request.");
  assert.equal(foreignOpen.stoppedTaskId, null);
  assert.equal(foreignOpen.outcome, null);

  assert.equal(
    mock.sessions.find((session) => session.id === "session-b-ended")?.ended_at,
    "2026-04-21T09:30:00.000Z",
  );
  assert.equal(
    mock.sessions.find((session) => session.id === "session-b-ended")?.duration_seconds,
    1800,
  );
  assert.equal(
    mock.sessions.find((session) => session.id === "session-b-open")?.ended_at,
    null,
  );
});

test("stopTimerSession fails closed without querying or writing when identity is unverified", async () => {
  for (const hooks of [
    { authError: { message: "JWT expired" } },
    { authUser: null },
  ]) {
    const mock = createTimerServiceSupabaseMock(
      [
        {
          id: "session-open",
          task_id: "task-1",
          started_at: "2026-04-21T09:30:00.000Z",
          ended_at: null,
          duration_seconds: null,
        },
      ],
      hooks,
    );

    const result = await stopTimerSession({
      sessionId: "session-open",
      supabase: mock.supabase,
      nowIso: "2026-04-21T10:00:00.000Z",
    });

    assert.equal(
      result.errorMessage,
      "Your session expired. Sign in again to stop the timer.",
    );
    assert.equal(result.stoppedTaskId, null);
    assert.equal(result.outcome, null);
    assert.equal(mock.fromCalls.length, 0, "no session query may run");
    assert.equal(mock.sessions[0]?.ended_at, null, "no write may run");
  }
});

test("stopTimerSession splits a live session across local midnight into day rows", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-midnight",
      task_id: "task-1",
      started_at: "2026-08-10T23:30:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  ]);

  const result = await stopTimerSession({
    sessionId: "session-midnight",
    supabase: mock.supabase,
    nowIso: "2026-08-11T00:30:00.000Z",
    timezone: "UTC",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(result.outcome, "stopped");
  assert.equal(result.stoppedTaskId, "task-1");

  const rows = mock.sessions
    .filter((session) => session.task_id === "task-1")
    .sort((left, right) => left.started_at.localeCompare(right.started_at));

  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((session) => ({
      started_at: session.started_at,
      ended_at: session.ended_at,
      duration_seconds: session.duration_seconds,
    })),
    [
      {
        started_at: "2026-08-10T23:30:00.000Z",
        ended_at: "2026-08-11T00:00:00.000Z",
        duration_seconds: 1800,
      },
      {
        started_at: "2026-08-11T00:00:00.000Z",
        ended_at: "2026-08-11T00:30:00.000Z",
        duration_seconds: 1800,
      },
    ],
  );
  // Total elapsed is preserved exactly; the final segment keeps the true end.
  const total = rows.reduce(
    (sum, session) => sum + Number(session.duration_seconds ?? 0),
    0,
  );
  assert.equal(total, 3600);
  assert.equal(
    result.stoppedSessionId,
    rows[rows.length - 1].id,
    "handoff notes must attach to the segment that carries the true end",
  );
});

test("stopTimerSession splits at the owner-local midnight, not UTC midnight", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-la",
      task_id: "task-1",
      // 23:00 on Aug 10 in Los Angeles (PDT, UTC-7).
      started_at: "2026-08-11T06:00:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  ]);

  const result = await stopTimerSession({
    sessionId: "session-la",
    supabase: mock.supabase,
    nowIso: "2026-08-11T08:00:00.000Z",
    timezone: "America/Los_Angeles",
  });

  assert.equal(result.errorMessage, null);
  const rows = mock.sessions
    .filter((session) => session.task_id === "task-1")
    .sort((left, right) => left.started_at.localeCompare(right.started_at));

  assert.deepEqual(
    rows.map((session) => [session.started_at, session.ended_at]),
    [
      ["2026-08-11T06:00:00.000Z", "2026-08-11T07:00:00.000Z"],
      ["2026-08-11T07:00:00.000Z", "2026-08-11T08:00:00.000Z"],
    ],
  );

  // The same instants in UTC stay on one day: the owner timezone is what
  // decides the split, so this must remain a single-row stop.
  const utcMock = createTimerServiceSupabaseMock([
    {
      id: "session-utc",
      task_id: "task-1",
      started_at: "2026-08-11T06:00:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  ]);
  await stopTimerSession({
    sessionId: "session-utc",
    supabase: utcMock.supabase,
    nowIso: "2026-08-11T08:00:00.000Z",
    timezone: "UTC",
  });
  assert.equal(utcMock.sessions.length, 1);
  assert.equal(utcMock.sessions[0]?.duration_seconds, 7200);
});

test("stopTimerSession writes one row per local day for a multi-day span", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-long",
      task_id: "task-1",
      started_at: "2026-08-10T22:00:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  ]);

  const result = await stopTimerSession({
    sessionId: "session-long",
    supabase: mock.supabase,
    nowIso: "2026-08-13T02:00:00.000Z",
    timezone: "UTC",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(result.outcome, "stopped");
  const rows = mock.sessions
    .filter((session) => session.task_id === "task-1")
    .sort((left, right) => left.started_at.localeCompare(right.started_at));

  assert.equal(rows.length, 4);
  assert.deepEqual(
    rows.map((session) => session.duration_seconds),
    [7200, 86400, 86400, 7200],
  );
  // No overlaps, no gaps, and the true end is last.
  for (let index = 1; index < rows.length; index += 1) {
    assert.equal(rows[index].started_at, rows[index - 1].ended_at);
  }
  assert.equal(rows[rows.length - 1].ended_at, "2026-08-13T02:00:00.000Z");
  assert.equal(
    rows.reduce((sum, session) => sum + Number(session.duration_seconds), 0),
    52 * 3600,
  );
});

test("stopTimerSession leaves the timer running when the split insert fails", async () => {
  const mock = createTimerServiceSupabaseMock(
    [
      {
        id: "session-unwritten",
        task_id: "task-1",
        started_at: "2026-08-10T23:30:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
    ],
    { insertError: { code: "57014", message: "canceling statement" } },
  );

  const result = await stopTimerSession({
    sessionId: "session-unwritten",
    supabase: mock.supabase,
    nowIso: "2026-08-11T00:30:00.000Z",
    timezone: "UTC",
  });

  assert.equal(
    result.errorMessage,
    "Unable to split this session across midnight right now. The timer is still running.",
  );
  assert.equal(result.outcome, null);
  assert.equal(mock.sessions.length, 1);
  assert.equal(mock.sessions[0]?.ended_at, null);
});

test("stopTimerSession splits a DST-transition night with the correct elapsed total", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-dst",
      task_id: "task-1",
      // Mar 7 23:00 EST → Mar 8 10:00 EDT; the local day is 23 hours long.
      started_at: "2026-03-08T04:00:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  ]);

  const result = await stopTimerSession({
    sessionId: "session-dst",
    supabase: mock.supabase,
    nowIso: "2026-03-08T14:00:00.000Z",
    timezone: "America/New_York",
  });

  assert.equal(result.errorMessage, null);
  const rows = mock.sessions
    .filter((session) => session.task_id === "task-1")
    .sort((left, right) => left.started_at.localeCompare(right.started_at));

  // Local midnight is 05:00Z (EST → EDT happens at 07:00Z).
  assert.deepEqual(
    rows.map((session) => [session.started_at, session.ended_at]),
    [
      ["2026-03-08T04:00:00.000Z", "2026-03-08T05:00:00.000Z"],
      ["2026-03-08T05:00:00.000Z", "2026-03-08T14:00:00.000Z"],
    ],
  );
  // 10 real hours: 1 before local midnight + 9 after (the skipped wall hour).
  assert.equal(
    rows.reduce((sum, session) => sum + Number(session.duration_seconds), 0),
    10 * 3600,
  );
});

test("splitting a midnight-crossing session never changes a window total", () => {
  const startedAtIso = "2026-08-10T23:30:00.000Z";
  const endedAtIso = "2026-08-11T00:30:00.000Z";
  const unsplitRows = [
    {
      task_id: "task-1",
      started_at: startedAtIso,
      ended_at: endedAtIso,
      duration_seconds: 3600,
    },
  ];
  const splitRows = buildTimerSessionDaySegments({
    startedAtIso,
    endedAtIso,
    timezone: "UTC",
  }).map((segment) => ({
    task_id: "task-1",
    started_at: segment.startedAtIso,
    ended_at: segment.endedAtIso,
    duration_seconds: segment.durationSeconds,
  }));

  const todayWindow = {
    startIso: "2026-08-11T00:00:00.000Z",
    endIso: "2026-08-11T23:59:59.999Z",
  };
  const weekWindow = {
    startIso: "2026-08-10T00:00:00.000Z",
    endIso: "2026-08-17T00:00:00.000Z",
  };

  for (const window of [todayWindow, weekWindow]) {
    const unsplitTotal = calculateExecutionEvidenceForWindow(unsplitRows, window, {
      nowIso: "2026-08-12T12:00:00.000Z",
    }).totalTrackedSeconds;
    const splitTotal = calculateExecutionEvidenceForWindow(splitRows, window, {
      nowIso: "2026-08-12T12:00:00.000Z",
    }).totalTrackedSeconds;
    assert.equal(splitTotal, unsplitTotal);
  }

  // Today only counts the in-day half; the week counts the whole session.
  assert.equal(
    calculateExecutionEvidenceForWindow(unsplitRows, todayWindow, {
      nowIso: "2026-08-12T12:00:00.000Z",
    }).totalTrackedSeconds,
    1800,
  );
  assert.equal(
    calculateExecutionEvidenceForWindow(splitRows, weekWindow, {
      nowIso: "2026-08-12T12:00:00.000Z",
    }).totalTrackedSeconds,
    3600,
  );
});

test("stopTimerSession rolls the split back when a concurrent stop won the race", async () => {
  const mock = createTimerServiceSupabaseMock(
    [
      {
        id: "session-raced",
        task_id: "task-1",
        started_at: "2026-08-10T23:30:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
    ],
    {
      beforeFinalize: (session) => {
        session.ended_at = "2026-08-11T00:00:00.000Z";
        session.duration_seconds = 1800;
      },
    },
  );

  const result = await stopTimerSession({
    sessionId: "session-raced",
    supabase: mock.supabase,
    nowIso: "2026-08-11T00:30:00.000Z",
    timezone: "UTC",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(result.outcome, "already_stopped");
  // The trailing day row written before losing the race is removed again.
  assert.equal(mock.sessions.length, 1);
  assert.equal(mock.sessions[0]?.id, "session-raced");
});

test("stopped sessions remain fixed across later aggregate requests", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-open",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  ]);

  await stopTimerSession({
    sessionId: "session-open",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  const atStop = calculateTimerAggregates(mock.sessions, {
    nowIso: "2026-04-21T10:00:00.000Z",
    todayWindow: {
      startIso: "2026-04-21T00:00:00.000Z",
      endIso: "2026-04-21T10:00:00.000Z",
    },
  });

  const afterRefresh = calculateTimerAggregates(mock.sessions, {
    nowIso: "2026-04-21T12:00:00.000Z",
    todayWindow: {
      startIso: "2026-04-21T00:00:00.000Z",
      endIso: "2026-04-21T12:00:00.000Z",
    },
  });

  assert.equal(atStop.trackedTotalSeconds, 1800);
  assert.equal(afterRefresh.trackedTotalSeconds, 1800);
  assert.equal(atStop.todayTotalDurationSeconds, 1800);
  assert.equal(afterRefresh.todayTotalDurationSeconds, 1800);
});

test("active-session query returns none after stop", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-open",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: null,
      duration_seconds: null,
      tasks: {
        title: "Fix timer",
        status: "in_progress",
        priority: "medium",
        goals: null,
        projects: { name: "Ops", slug: "ops" },
      },
    },
  ]);

  await stopTimerSession({
    sessionId: "session-open",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  const activeSession = await getActiveTimerSession({
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:05:00.000Z",
  });

  assert.equal(activeSession.errorMessage, null);
  assert.equal(activeSession.data, null);
});

test("later stop-style requests cannot extend an already stopped session", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-open",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  ]);

  const firstStop = await stopTimerSession({
    sessionId: "session-open",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });
  const secondStop = await stopTimerSession({
    sessionId: "session-open",
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:15:00.000Z",
  });

  assert.equal(firstStop.errorMessage, null);
  assert.equal(firstStop.outcome, "stopped");
  assert.equal(secondStop.errorMessage, null);
  assert.equal(secondStop.outcome, "already_stopped");
  assert.equal(secondStop.stoppedTaskId, "task-1");
  assert.equal(mock.sessions[0]?.ended_at, "2026-04-21T10:00:00.000Z");
  assert.equal(mock.sessions[0]?.duration_seconds, 1800);
});

type MockHandoffSession = {
  id: string;
  task_id: string;
  owner_user_id: string;
  ended_at: string | null;
  handoff_note: string | null;
};

function createHandoffNoteSupabaseMock(
  rows: MockHandoffSession[],
  options: { authUser?: { id: string } | null; updateError?: boolean } = {},
) {
  const authUser = options.authUser === undefined ? { id: "owner-a" } : options.authUser;
  const updates: Array<{ id: string; payload: Record<string, unknown> }> = [];

  return {
    supabase: {
      auth: {
        getUser: async () => ({ data: { user: authUser }, error: null }),
      },
      from(table: string) {
        assert.equal(table, "task_sessions");
        return {
          update(payload: Record<string, unknown>) {
            const state = {
              id: "",
              taskId: "",
              ownerUserId: "",
              requireEnded: false,
            };
            return {
              eq(column: string, value: string) {
                if (column === "id") state.id = value;
                else if (column === "task_id") state.taskId = value;
                else {
                  assert.equal(column, "owner_user_id");
                  state.ownerUserId = value;
                }
                return this;
              },
              not(column: string, operator: string, value: null) {
                assert.equal(column, "ended_at");
                assert.equal(operator, "is");
                assert.equal(value, null);
                state.requireEnded = true;
                return this;
              },
              select(columns: string) {
                assert.equal(columns, "id");
                return {
                  maybeSingle: async () => {
                    if (options.updateError) {
                      return { data: null, error: { message: "write failed" } };
                    }
                    const row = rows.find(
                      (item) =>
                        item.id === state.id &&
                        item.task_id === state.taskId &&
                        item.owner_user_id === state.ownerUserId &&
                        (!state.requireEnded || item.ended_at !== null),
                    );
                    if (!row) return { data: null, error: null };
                    row.handoff_note = String(payload.handoff_note ?? "");
                    updates.push({ id: row.id, payload });
                    return { data: { id: row.id }, error: null };
                  },
                };
              },
            };
          },
          select(columns: string) {
            assert.equal(columns, "handoff_note");
            const state = { taskId: "", requireNote: false };
            return {
              eq(column: string, value: string) {
                assert.equal(column, "task_id");
                state.taskId = value;
                return this;
              },
              not(column: string, operator: string, value: null) {
                assert.equal(column, "handoff_note");
                assert.equal(operator, "is");
                assert.equal(value, null);
                state.requireNote = true;
                return this;
              },
              order(column: string) {
                assert.equal(column, "ended_at");
                return this;
              },
              limit() {
                return this;
              },
              async maybeSingle() {
                const matches = rows
                  .filter(
                    (row) =>
                      row.task_id === state.taskId &&
                      (!state.requireNote || row.handoff_note !== null),
                  )
                  .sort(
                    (left, right) =>
                      new Date(right.ended_at ?? 0).getTime() -
                      new Date(left.ended_at ?? 0).getTime(),
                  );
                return {
                  data: matches[0] ? { handoff_note: matches[0].handoff_note } : null,
                  error: null,
                };
              },
            };
          },
        };
      },
    } as never,
    rows,
    updates,
  };
}

test("saveTimerSessionHandoffNote writes the trimmed note to the exact stopped owner session", async () => {
  const mock = createHandoffNoteSupabaseMock([
    {
      id: "session-stopped",
      task_id: "task-1",
      owner_user_id: "owner-a",
      ended_at: "2026-04-21T10:00:00.000Z",
      handoff_note: null,
    },
  ]);

  const result = await saveTimerSessionHandoffNote(
    {
      sessionId: "session-stopped",
      taskId: "task-1",
      note: "  Next: wire the\n resume path  ",
    },
    { supabase: mock.supabase, nowIso: "2026-04-21T10:01:00.000Z" },
  );

  assert.equal(result.errorMessage, null);
  assert.equal(mock.rows[0]?.handoff_note, "Next: wire the resume path");
  assert.deepEqual(mock.updates, [
    {
      id: "session-stopped",
      payload: {
        handoff_note: "Next: wire the resume path",
        updated_at: "2026-04-21T10:01:00.000Z",
      },
    },
  ]);
});

test("saveTimerSessionHandoffNote refuses a session that is not the task's stopped owner row", async () => {
  const mock = createHandoffNoteSupabaseMock([
    {
      id: "session-other-owner",
      task_id: "task-1",
      owner_user_id: "owner-b",
      ended_at: "2026-04-21T10:00:00.000Z",
      handoff_note: null,
    },
    {
      id: "session-still-open",
      task_id: "task-1",
      owner_user_id: "owner-a",
      ended_at: null,
      handoff_note: null,
    },
  ]);

  const foreign = await saveTimerSessionHandoffNote(
    { sessionId: "session-other-owner", taskId: "task-1", note: "leak attempt" },
    { supabase: mock.supabase },
  );
  const open = await saveTimerSessionHandoffNote(
    { sessionId: "session-still-open", taskId: "task-1", note: "open attempt" },
    { supabase: mock.supabase },
  );

  assert.equal(foreign.errorMessage, "That stopped session no longer matches this task.");
  assert.equal(open.errorMessage, "That stopped session no longer matches this task.");
  assert.deepEqual(mock.updates, []);
  assert.equal(mock.rows[0]?.handoff_note, null);
});

test("saveTimerSessionHandoffNote trims and rejects overlong notes without writing", async () => {
  const mock = createHandoffNoteSupabaseMock([
    {
      id: "session-stopped",
      task_id: "task-1",
      owner_user_id: "owner-a",
      ended_at: "2026-04-21T10:00:00.000Z",
      handoff_note: null,
    },
  ]);

  const blank = await saveTimerSessionHandoffNote(
    { sessionId: "session-stopped", taskId: "task-1", note: "   " },
    { supabase: mock.supabase },
  );
  const overlong = await saveTimerSessionHandoffNote(
    {
      sessionId: "session-stopped",
      taskId: "task-1",
      note: "x".repeat(TIMER_HANDOFF_NOTE_MAX_LENGTH + 1),
    },
    { supabase: mock.supabase },
  );

  assert.equal(blank.errorMessage, null);
  assert.equal(
    overlong.errorMessage,
    `Handoff note must be ${TIMER_HANDOFF_NOTE_MAX_LENGTH} characters or fewer.`,
  );
  assert.deepEqual(mock.updates, []);
});

test("saveTimerSessionHandoffNote fails closed without a verified identity", async () => {
  const mock = createHandoffNoteSupabaseMock(
    [
      {
        id: "session-stopped",
        task_id: "task-1",
        owner_user_id: "owner-a",
        ended_at: "2026-04-21T10:00:00.000Z",
        handoff_note: null,
      },
    ],
    { authUser: null },
  );

  const result = await saveTimerSessionHandoffNote(
    { sessionId: "session-stopped", taskId: "task-1", note: "hello" },
    { supabase: mock.supabase },
  );

  assert.equal(result.errorMessage, "Your session expired. Sign in again to save the note.");
  assert.deepEqual(mock.updates, []);
});

test("getLatestTaskHandoffNote returns the latest non-empty note for the task", async () => {
  const mock = createHandoffNoteSupabaseMock([
    {
      id: "session-old-note",
      task_id: "task-1",
      owner_user_id: "owner-a",
      ended_at: "2026-04-19T10:00:00.000Z",
      handoff_note: "Older note",
    },
    {
      id: "session-no-note",
      task_id: "task-1",
      owner_user_id: "owner-a",
      ended_at: "2026-04-21T10:00:00.000Z",
      handoff_note: null,
    },
    {
      id: "session-latest-note",
      task_id: "task-1",
      owner_user_id: "owner-a",
      ended_at: "2026-04-20T10:00:00.000Z",
      handoff_note: "Latest note",
    },
    {
      id: "session-other-task",
      task_id: "task-2",
      owner_user_id: "owner-a",
      ended_at: "2026-04-22T10:00:00.000Z",
      handoff_note: "Wrong task",
    },
  ]);

  const result = await getLatestTaskHandoffNote("task-1", { supabase: mock.supabase });

  assert.equal(result.errorMessage, null);
  assert.equal(result.data, "Latest note");
});

function createTimerStartSupabaseMock(options: {
  task?: { id: string; status: string; archived_at: string | null } | null;
  openSessions?: MockTimerSession[];
  /** Already-stopped sessions used to classify the resume gap. */
  previousSessions?: MockTimerSession[];
  /** All owner sessions considered by the backdated-start overlap check. */
  allSessions?: MockTimerSession[];
  insertError?: { code: string; message: string } | null;
  updateError?: { code: string; message: string } | null;
}) {
  const insertedSessions: Array<Record<string, unknown>> = [];
  const finalizedSessions: Array<{
    sessionId: string;
    endedAt: string;
    durationSeconds: number;
  }> = [];
  const sessions = (options.openSessions ?? []).map((session) => ({ ...session }));
  const previousSessions = (options.previousSessions ?? []).map((session) => ({
    ...session,
  }));

  function createLatestEndedQuery() {
    const state = { taskId: "" };
    return {
      eq(column: string, value: string) {
        assert.equal(column, "task_id");
        state.taskId = value;
        return this;
      },
      not(column: string) {
        assert.equal(column, "ended_at");
        return this;
      },
      order(column: string) {
        assert.equal(column, "ended_at");
        return this;
      },
      limit() {
        return this;
      },
      async maybeSingle() {
        const rows = previousSessions
          .filter(
            (session) =>
              session.task_id === state.taskId && session.ended_at !== null,
          )
          .sort(
            (left, right) =>
              new Date(right.ended_at ?? 0).getTime() -
              new Date(left.ended_at ?? 0).getTime(),
          );
        return { data: rows[0] ? { ended_at: rows[0].ended_at } : null, error: null };
      },
    };
  }

  function createOverlapQuery() {
    const state = { endedGt: "", startedLt: "" };
    const chain = {
      not(column: string, operator: string, value: null) {
        assert.deepEqual([column, operator, value], ["ended_at", "is", null]);
        return chain;
      },
      gt(column: string, value: string) {
        assert.equal(column, "ended_at");
        state.endedGt = value;
        return chain;
      },
      lt(column: string, value: string) {
        assert.equal(column, "started_at");
        state.startedLt = value;
        return chain;
      },
      limit(count: number) {
        assert.equal(count, 1);
        return chain;
      },
      async maybeSingle() {
        const overlapping = (options.allSessions ?? []).filter(
          (session) =>
            session.ended_at !== null &&
            Date.parse(session.ended_at) > Date.parse(state.endedGt) &&
            Date.parse(session.started_at) < Date.parse(state.startedLt),
        );
        return {
          data: overlapping[0] ? { id: overlapping[0].id } : null,
          error: null,
        };
      },
    };
    return chain;
  }

  return {
    supabase: {
      from(table: string) {
        if (table === "task_sessions") {
          return {
            select(columns: string) {
              if (columns === "ended_at") {
                return createLatestEndedQuery();
              }
              if (columns === "id") {
                return createOverlapQuery();
              }
              assert.equal(columns, "id, task_id, started_at");
              return {
                is(column: string, value: null) {
                  assert.equal(column, "ended_at");
                  assert.equal(value, null);
                  return this;
                },
                order(column: string) {
                  assert.equal(column, "started_at");
                  return this;
                },
                limit() {
                  return Promise.resolve({
                    data: sessions
                      .filter((session) => session.ended_at === null)
                      .map((session) => ({
                        id: session.id,
                        task_id: session.task_id,
                        started_at: session.started_at,
                      })),
                    error: null,
                  });
                },
              };
            },
            update(payload: Record<string, unknown>) {
              const state = { sessionId: "", requireOpen: false };
              return {
                eq(column: string, value: string) {
                  assert.equal(column, "id");
                  state.sessionId = value;
                  return this;
                },
                is(column: string, value: null) {
                  assert.equal(column, "ended_at");
                  assert.equal(value, null);
                  state.requireOpen = true;
                  return this;
                },
                select(columns: string) {
                  assert.equal(columns, "id");
                  return {
                    maybeSingle: async () => {
                      if (options.updateError) {
                        return { data: null, error: options.updateError };
                      }
                      const session = sessions.find(
                        (item) =>
                          item.id === state.sessionId &&
                          (!state.requireOpen || item.ended_at === null),
                      );
                      if (!session) {
                        return { data: null, error: null };
                      }
                      session.ended_at = String(payload.ended_at ?? "");
                      session.duration_seconds = Number(
                        payload.duration_seconds ?? 0,
                      );
                      finalizedSessions.push({
                        sessionId: session.id,
                        endedAt: session.ended_at,
                        durationSeconds: session.duration_seconds,
                      });
                      return { data: { id: session.id }, error: null };
                    },
                  };
                },
              };
            },
            insert(payload: Record<string, unknown>) {
              insertedSessions.push(payload);
              return Promise.resolve({ error: options.insertError ?? null });
            },
          };
        }

        if (table === "tasks") {
          return {
            select(columns: string) {
              assert.equal(columns, "id, status, archived_at");
              const state = { taskId: "" };
              return {
                eq(column: string, value: string) {
                  assert.equal(column, "id");
                  state.taskId = value;
                  return this;
                },
                maybeSingle: async () => ({
                  data:
                    options.task && options.task.id === state.taskId
                      ? options.task
                      : null,
                  error: null,
                }),
              };
            },
          };
        }

        throw new Error(`Unexpected table: ${table}`);
      },
    } as never,
    insertedSessions,
    finalizedSessions,
    sessions,
    previousSessions,
  };
}

test("startTimerForTask rejects done, completed, and canceled statuses", async () => {
  for (const [status, expectedError] of [
    ["done", "Completed tasks cannot start timers."],
    ["complete", "Completed tasks cannot start timers."],
    ["completed", "Completed tasks cannot start timers."],
    ["canceled", "Canceled tasks cannot start timers."],
    ["cancelled", "Canceled tasks cannot start timers."],
  ]) {
    const mock = createTimerStartSupabaseMock({
      task: { id: "task-1", status, archived_at: null },
    });

    const result = await startTimerForTask("task-1", {
      supabase: mock.supabase,
      nowIso: "2026-04-21T10:00:00.000Z",
    });

    assert.equal(result.errorMessage, expectedError);
    assert.equal(mock.insertedSessions.length, 0);
  }
});

test("startTimerForTask rejects archived tasks", async () => {
  const mock = createTimerStartSupabaseMock({
    task: {
      id: "task-1",
      status: "todo",
      archived_at: "2026-04-21T09:00:00.000Z",
    },
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  assert.equal(result.errorMessage, "Archived tasks cannot start timers.");
  assert.equal(mock.insertedSessions.length, 0);
});

test("startTimerForTask refuses review work until it returns to in progress", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "review", archived_at: null },
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  assert.equal(
    result.errorMessage,
    "Move this task to In progress before starting a timer.",
  );
  assert.equal(mock.insertedSessions.length, 0);
});

test("startTimerForTask still starts for todo and in-progress tasks", async () => {
  for (const status of ["todo", "in_progress"]) {
    const mock = createTimerStartSupabaseMock({
      task: { id: "task-1", status, archived_at: null },
    });

    const result = await startTimerForTask("task-1", {
      supabase: mock.supabase,
      nowIso: "2026-04-21T10:00:00.000Z",
    });

    assert.equal(result.errorMessage, null);
    assert.deepEqual(mock.insertedSessions, [
      {
        task_id: "task-1",
        started_at: "2026-04-21T10:00:00.000Z",
      },
    ]);
  }
});

test("startTimerForTask resumes a same-day pause under an hour without backdating the start", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "in_progress", archived_at: null },
    previousSessions: [
      {
        id: "session-paused",
        task_id: "task-1",
        started_at: "2026-04-21T09:00:00.000Z",
        ended_at: "2026-04-21T09:30:00.000Z",
        duration_seconds: 1800,
      },
    ],
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    timezone: "UTC",
  });

  assert.equal(result.errorMessage, null);
  assert.equal("resumeKind" in result ? result.resumeKind : null, "resume_same_day");
  // The pause already ended at 09:30. The resumed block begins at now, so the
  // 30-minute gap is never filled with tracked time.
  assert.deepEqual(mock.insertedSessions, [
    { task_id: "task-1", started_at: "2026-04-21T10:00:00.000Z" },
  ]);
  assert.deepEqual(mock.finalizedSessions, []);
});

test("startTimerForTask starts fresh after a same-day gap of 60 minutes or more", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "in_progress", archived_at: null },
    previousSessions: [
      {
        id: "session-paused",
        task_id: "task-1",
        started_at: "2026-04-21T08:00:00.000Z",
        ended_at: "2026-04-21T09:00:00.000Z",
        duration_seconds: 3600,
      },
    ],
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    timezone: "UTC",
  });

  assert.equal(result.errorMessage, null);
  assert.equal("resumeKind" in result ? result.resumeKind : null, "restart_after_gap");
  assert.deepEqual(mock.insertedSessions, [
    { task_id: "task-1", started_at: "2026-04-21T10:00:00.000Z" },
  ]);
  // The prior session stays finalized at its pause timestamp.
  assert.equal(mock.previousSessions?.[0]?.ended_at, "2026-04-21T09:00:00.000Z");
  assert.deepEqual(mock.finalizedSessions, []);
});

test("startTimerForTask starts fresh across local midnight even for a short gap", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "in_progress", archived_at: null },
    previousSessions: [
      {
        id: "session-paused",
        task_id: "task-1",
        started_at: "2026-04-20T23:20:00.000Z",
        ended_at: "2026-04-20T23:50:00.000Z",
        duration_seconds: 1800,
      },
    ],
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T00:10:00.000Z",
    timezone: "UTC",
  });

  assert.equal(result.errorMessage, null);
  assert.equal("resumeKind" in result ? result.resumeKind : null, "restart_after_gap");
  assert.deepEqual(mock.insertedSessions, [
    { task_id: "task-1", started_at: "2026-04-21T00:10:00.000Z" },
  ]);
  assert.deepEqual(mock.finalizedSessions, []);
});

test("startTimerForTask resume boundaries never overlap the stopped session", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "in_progress", archived_at: null },
    previousSessions: [
      {
        id: "session-paused",
        task_id: "task-1",
        started_at: "2026-04-21T09:00:00.000Z",
        ended_at: "2026-04-21T09:45:00.000Z",
        duration_seconds: 2700,
      },
    ],
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    timezone: "UTC",
  });

  assert.equal(result.errorMessage, null);
  const insertedStart = Date.parse(
    String(mock.insertedSessions[0]?.started_at ?? ""),
  );
  const previousEnd = Date.parse(
    String(mock.previousSessions?.[0]?.ended_at ?? ""),
  );
  assert.ok(insertedStart > previousEnd, "resume must start after the pause");
  assert.equal(insertedStart, Date.parse("2026-04-21T10:00:00.000Z"));
});

test("a same-day resume never counts the paused gap as tracked time", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "in_progress", archived_at: null },
    previousSessions: [
      {
        id: "session-paused",
        task_id: "task-1",
        started_at: "2026-04-21T09:00:00.000Z",
        ended_at: "2026-04-21T09:30:00.000Z",
        duration_seconds: 1800,
      },
    ],
  });

  await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    timezone: "UTC",
  });

  // 09:00–09:30 recorded, 10:00–10:15 running: the 30-minute pause (09:30–10:00)
  // contributes nothing. Filling it would report 4,500 seconds instead of 2,700.
  const aggregates = calculateTimerAggregates(
    [
      {
        task_id: "task-1",
        started_at: "2026-04-21T09:00:00.000Z",
        ended_at: "2026-04-21T09:30:00.000Z",
        duration_seconds: 1800,
        tasks: { title: "Focus" },
      },
      {
        task_id: "task-1",
        started_at: String(mock.insertedSessions[0]?.started_at),
        ended_at: null,
        duration_seconds: null,
        tasks: { title: "Focus" },
      },
    ],
    {
      nowIso: "2026-04-21T10:15:00.000Z",
      todayWindow: {
        startIso: "2026-04-21T00:00:00.000Z",
        endIso: "2026-04-21T10:15:00.000Z",
      },
    },
  );

  assert.equal(aggregates.todayTotalDurationSeconds, 2700);
});

test("startTimerForTask translates a 23505 insert conflict into the already-running message", async () => {
  // Simulates the race loss against the task_sessions_owner_open_unique
  // partial unique index after the open-session pre-check saw none.
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "todo", archived_at: null },
    insertError: {
      code: "23505",
      message:
        'duplicate key value violates unique constraint "task_sessions_owner_open_unique"',
    },
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  assert.equal(result.errorMessage, "A timer is already running. Stop it first.");
  assert.equal(mock.insertedSessions.length, 1);
});

test("startTimerForTask keeps the explicit stop-first contract without the switch option", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-new", status: "todo", archived_at: null },
    openSessions: [
      {
        id: "session-open",
        task_id: "task-old",
        started_at: "2026-04-21T09:30:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
    ],
  });

  const result = await startTimerForTask("task-new", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  assert.equal(result.errorMessage, "A timer is already running. Stop it first.");
  assert.deepEqual(mock.finalizedSessions, []);
  assert.deepEqual(mock.insertedSessions, []);
});

test("startTimerForTask switch finalizes the active interval before inserting the new one", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-new", status: "in_progress", archived_at: null },
    openSessions: [
      {
        id: "session-open",
        task_id: "task-old",
        started_at: "2026-04-21T09:30:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
    ],
  });

  const result = await startTimerForTask("task-new", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    switchFromActive: true,
  });

  assert.equal(result.errorMessage, null);
  assert.equal("outcome" in result ? result.outcome : null, "switched");
  assert.deepEqual(mock.finalizedSessions, [
    {
      sessionId: "session-open",
      endedAt: "2026-04-21T10:00:00.000Z",
      durationSeconds: 1800,
    },
  ]);
  assert.deepEqual(mock.insertedSessions, [
    { task_id: "task-new", started_at: "2026-04-21T10:00:00.000Z" },
  ]);
  assert.equal(mock.sessions[0]?.ended_at, "2026-04-21T10:00:00.000Z");
  assert.equal(mock.sessions[0]?.duration_seconds, 1800);
});

test("startTimerForTask switch preserves guards for the incoming task", async () => {
  for (const [task, expectedError] of [
    [
      { id: "task-new", status: "review", archived_at: null },
      "Move this task to In progress before starting a timer.",
    ],
    [
      {
        id: "task-new",
        status: "todo",
        archived_at: "2026-04-21T09:00:00.000Z",
      },
      "Archived tasks cannot start timers.",
    ],
    [
      { id: "task-new", status: "done", archived_at: null },
      "Completed tasks cannot start timers.",
    ],
  ] as const) {
    const mock = createTimerStartSupabaseMock({
      task,
      openSessions: [
        {
          id: "session-open",
          task_id: "task-old",
          started_at: "2026-04-21T09:30:00.000Z",
          ended_at: null,
          duration_seconds: null,
        },
      ],
    });

    const result = await startTimerForTask("task-new", {
      supabase: mock.supabase,
      nowIso: "2026-04-21T10:00:00.000Z",
      switchFromActive: true,
    });

    assert.equal(result.errorMessage, expectedError);
    assert.deepEqual(mock.finalizedSessions, []);
    assert.deepEqual(mock.insertedSessions, []);
    assert.equal(mock.sessions[0]?.ended_at, null);
  }
});

test("startTimerForTask switch still rejects multiple open sessions", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-new", status: "todo", archived_at: null },
    openSessions: [
      {
        id: "session-a",
        task_id: "task-a",
        started_at: "2026-04-21T09:00:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
      {
        id: "session-b",
        task_id: "task-b",
        started_at: "2026-04-21T09:30:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
    ],
  });

  const result = await startTimerForTask("task-new", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    switchFromActive: true,
  });

  assert.equal(
    result.errorMessage,
    "Multiple open sessions detected. Resolve the conflict before starting a new timer.",
  );
  assert.deepEqual(mock.finalizedSessions, []);
  assert.deepEqual(mock.insertedSessions, []);
});

test("startTimerForTask switch reports the conflict when a concurrent start wins the unique index", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-new", status: "todo", archived_at: null },
    openSessions: [
      {
        id: "session-open",
        task_id: "task-old",
        started_at: "2026-04-21T09:30:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
    ],
    insertError: {
      code: "23505",
      message:
        'duplicate key value violates unique constraint "task_sessions_owner_open_unique"',
    },
  });

  const result = await startTimerForTask("task-new", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    switchFromActive: true,
  });

  assert.equal(result.errorMessage, "A timer is already running. Stop it first.");
  // The old interval still closes exactly once; the failed insert never opens.
  assert.equal(mock.finalizedSessions.length, 1);
  assert.equal(mock.insertedSessions.length, 1);
});

test("startTimerForTask switch does not insert when finalizing the active session fails", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-new", status: "todo", archived_at: null },
    openSessions: [
      {
        id: "session-open",
        task_id: "task-old",
        started_at: "2026-04-21T09:30:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
    ],
    updateError: { code: "PGRST301", message: "JWT expired" },
  });

  const result = await startTimerForTask("task-new", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    switchFromActive: true,
  });

  assert.equal(result.errorMessage, "Unable to stop timer right now.");
  assert.deepEqual(mock.insertedSessions, []);
});

test("startTimerForTask switch on the already-active task is a no-op", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-old", status: "in_progress", archived_at: null },
    openSessions: [
      {
        id: "session-open",
        task_id: "task-old",
        started_at: "2026-04-21T09:30:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
    ],
  });

  const result = await startTimerForTask("task-old", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    switchFromActive: true,
  });

  assert.equal(result.errorMessage, null);
  assert.equal("outcome" in result ? result.outcome : null, "already_active");
  assert.deepEqual(mock.finalizedSessions, []);
  assert.deepEqual(mock.insertedSessions, []);
});

test("startTimerForTask switch with no active session starts normally", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-new", status: "todo", archived_at: null },
  });

  const result = await startTimerForTask("task-new", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    switchFromActive: true,
  });

  assert.equal(result.errorMessage, null);
  assert.equal("outcome" in result ? result.outcome : null, "started");
  assert.deepEqual(mock.finalizedSessions, []);
  assert.deepEqual(mock.insertedSessions, [
    { task_id: "task-new", started_at: "2026-04-21T10:00:00.000Z" },
  ]);
});

test("startTimerForTask keeps the generic failure for non-conflict insert errors", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "todo", archived_at: null },
    insertError: { code: "PGRST301", message: "JWT expired" },
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  assert.equal(result.errorMessage, "Unable to start timer right now.");
});

test("active timer session preserves selected scheduled task context", async () => {
  const mock = createTimerServiceSupabaseMock([
    {
      id: "session-open",
      task_id: "scheduled-task",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: null,
      duration_seconds: null,
      tasks: {
        title: "Scheduled focus block",
        status: "in_progress",
        priority: "high",
        goals: { title: "Execution quality" },
        projects: { name: "EGA House", slug: "ega-house" },
      },
    },
  ]);

  const activeSession = await getActiveTimerSession({
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
  });

  assert.equal(activeSession.errorMessage, null);
  assert.deepEqual(activeSession.data, {
    sessionId: "session-open",
    taskId: "scheduled-task",
    startedAt: "2026-04-21T09:30:00.000Z",
    elapsedLabel: "30m 0s",
    taskTitle: "Scheduled focus block",
    taskStatus: "in_progress",
    taskPriority: "high",
    projectName: "EGA House",
    projectSlug: "ega-house",
    goalTitle: "Execution quality",
  });
});

test("web Timer tracked-today window equals the canonical Hono Timer local-day window", async () => {
  // The web Timer path (getTimerWorkspaceData -> getCurrentDayWindow) and the
  // Hono Timer transport (getTimerWorkspace -> resolveTimeContext dayWindow)
  // must derive the same local-day boundary for the same actor/clock. Both
  // reduce to the canonical getCurrentLocalDayWindow primitive.
  const { getCurrentDayWindow } = await import("@/lib/task-session");
  const { getCurrentLocalDayWindow } = await import("@ega/domain/time-context");

  const now = new Date("2026-04-27T15:30:00.000Z");
  for (const timezone of [
    "Africa/Casablanca",
    "Asia/Tokyo",
    "America/New_York",
    "America/Los_Angeles",
  ]) {
    const webWindow = getCurrentDayWindow(now, timezone);
    const canonical = getCurrentLocalDayWindow(timezone, now);
    assert.equal(webWindow.startIso, canonical.startUtcIso);
    assert.equal(webWindow.endIso, now.toISOString());
  }
});

test("web Timer today window is DST-safe across the fall-back day", async () => {
  const { getCurrentDayWindow } = await import("@/lib/task-session");
  // 2026-11-01 is the 25-hour fall-back day in America/New_York.
  const now = new Date("2026-11-01T12:00:00.000Z");
  const window = getCurrentDayWindow(now, "America/New_York");
  assert.equal(window.startIso, "2026-11-01T04:00:00.000Z");
  assert.equal(window.endIso, now.toISOString());
});

function createDeleteSessionSupabaseMock(options: {
  session?: MockTimerSession | null;
  authUser?: { id: string } | null;
  authError?: { message: string } | null;
  deleteError?: { code: string; message: string } | null;
  deleteReturnsRow?: boolean;
}) {
  const authUser = options.authUser === undefined ? { id: "owner-a" } : options.authUser;
  const deletedIds: string[] = [];
  const selectFilters = { id: null as string | null, ownerUserId: null as string | null };

  return {
    deletedIds,
    supabase: {
      auth: {
        getUser: async () => {
          if (options.authError) {
            return { data: { user: null }, error: options.authError };
          }
          return { data: { user: authUser }, error: null };
        },
      },
      from(table: string) {
        assert.equal(table, "task_sessions");
        return {
          select(columns: string) {
            assert.equal(columns, "id, task_id, started_at, ended_at, duration_seconds, work_block_id");
            return {
              eq(column: string, value: string) {
                if (column === "id") {
                  selectFilters.id = value;
                } else {
                  assert.equal(column, "owner_user_id");
                  selectFilters.ownerUserId = value;
                }
                return this;
              },
              maybeSingle: async () => {
                const session = options.session ?? null;
                if (
                  !session ||
                  session.id !== selectFilters.id ||
                  (selectFilters.ownerUserId !== null &&
                    (session.owner_user_id ?? "owner-a") !== selectFilters.ownerUserId)
                ) {
                  return { data: null, error: null };
                }
                return { data: session, error: null };
              },
            };
          },
          delete() {
            const state = { id: null as string | null, ownerUserId: null as string | null };
            return {
              eq(column: string, value: string) {
                if (column === "id") {
                  state.id = value;
                } else {
                  assert.equal(column, "owner_user_id");
                  state.ownerUserId = value;
                }
                return this;
              },
              select(columns: string) {
                assert.equal(columns, "id");
                return {
                  maybeSingle: async () => {
                    if (options.deleteError) {
                      return { data: null, error: options.deleteError };
                    }
                    if (options.deleteReturnsRow === false) {
                      return { data: null, error: null };
                    }
                    deletedIds.push(String(state.id));
                    return { data: { id: state.id }, error: null };
                  },
                };
              },
            };
          },
        };
      },
    } as never,
  };
}

test("deleteTimerSession deletes a completed owner-scoped session", async () => {
  const mock = createDeleteSessionSupabaseMock({
    session: {
      id: "session-done",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: "2026-04-21T10:00:00.000Z",
      duration_seconds: 1800,
    },
  });

  const result = await deleteTimerSession({
    sessionId: "session-done",
    supabase: mock.supabase,
  });

  assert.equal(result.errorMessage, null);
  assert.deepEqual(mock.deletedIds, ["session-done"]);
});

test("deleteTimerSession refuses to delete an open interval", async () => {
  const mock = createDeleteSessionSupabaseMock({
    session: {
      id: "session-open",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
  });

  const result = await deleteTimerSession({
    sessionId: "session-open",
    supabase: mock.supabase,
  });

  assert.equal(result.errorMessage, "Stop the timer before deleting this session.");
  assert.deepEqual(mock.deletedIds, []);
});

test("deleteTimerSession rejects an unauthenticated caller before reading the row", async () => {
  const mock = createDeleteSessionSupabaseMock({
    authUser: null,
    session: {
      id: "session-done",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: "2026-04-21T10:00:00.000Z",
      duration_seconds: 1800,
    },
  });

  const result = await deleteTimerSession({
    sessionId: "session-done",
    supabase: mock.supabase,
  });

  assert.equal(result.errorMessage, "Your session expired. Sign in again to delete sessions.");
  assert.deepEqual(mock.deletedIds, []);
});

test("deleteTimerSession surfaces an unavailable delete without claiming success", async () => {
  const mock = createDeleteSessionSupabaseMock({
    session: {
      id: "session-done",
      task_id: "task-1",
      started_at: "2026-04-21T09:30:00.000Z",
      ended_at: "2026-04-21T10:00:00.000Z",
      duration_seconds: 1800,
    },
    deleteError: { code: "PGRST301", message: "JWT expired" },
  });

  const result = await deleteTimerSession({
    sessionId: "session-done",
    supabase: mock.supabase,
  });

  assert.equal(result.errorMessage, "Unable to delete this session right now.");
  assert.deepEqual(mock.deletedIds, []);
});

test("deleteTimerSession reports a missing owner-scoped row", async () => {
  const mock = createDeleteSessionSupabaseMock({ session: null });

  const result = await deleteTimerSession({
    sessionId: "session-other-owner",
    supabase: mock.supabase,
  });

  assert.equal(result.errorMessage, "No timer session matches this request.");
  assert.deepEqual(mock.deletedIds, []);
});

function createManualSessionSupabaseMock(options: {
  task?: { id: string; status: string; archived_at: string | null } | null;
  authUser?: { id: string } | null;
  authError?: { message: string } | null;
  taskError?: { code: string; message: string } | null;
  insertError?: { code: string; message: string } | null;
} = {}) {
  const authUser =
    options.authUser === undefined ? { id: "owner-a" } : options.authUser;
  const insertedSessions: Array<Record<string, unknown>> = [];

  return {
    insertedSessions,
    supabase: {
      auth: {
        getUser: async () => {
          if (options.authError) {
            return { data: { user: null }, error: options.authError };
          }
          return { data: { user: authUser }, error: null };
        },
      },
      from(table: string) {
        if (table === "task_sessions") {
          return {
            insert(payload: Record<string, unknown> | Array<Record<string, unknown>>) {
              const rows = Array.isArray(payload) ? payload : [payload];
              insertedSessions.push(...rows);
              return Promise.resolve({ error: options.insertError ?? null });
            },
          };
        }

        assert.equal(table, "tasks");
        return {
          select(columns: string) {
            assert.equal(columns, "id, status, archived_at");
            const state = { taskId: "" };
            return {
              eq(column: string, value: string) {
                assert.equal(column, "id");
                state.taskId = value;
                return this;
              },
              maybeSingle: async () => {
                if (options.taskError) {
                  return { data: null, error: options.taskError };
                }
                return {
                  data:
                    options.task && options.task.id === state.taskId
                      ? options.task
                      : null,
                  error: null,
                };
              },
            };
          },
        };
      },
    } as never,
  };
}

const MANUAL_TASK = { id: "task-1", status: "in_progress", archived_at: null };

test("createManualSession persists explicit owner-local times with a server-computed duration", async () => {
  const mock = createManualSessionSupabaseMock({ task: MANUAL_TASK });

  const result = await createManualSession(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "times",
      startTime: "09:00",
      endTime: "10:30",
    },
    {
      timezone: "UTC",
      nowIso: "2026-04-21T12:00:00.000Z",
      supabase: mock.supabase,
    },
  );

  assert.equal(result.errorMessage, null);
  assert.deepEqual(mock.insertedSessions, [
    {
      owner_user_id: "owner-a",
      task_id: "task-1",
      started_at: "2026-04-21T09:00:00.000Z",
      ended_at: "2026-04-21T10:30:00.000Z",
      duration_seconds: 5400,
    },
  ]);
});

test("createManualSession derives shorthand-duration start/end on the server", async () => {
  const mock = createManualSessionSupabaseMock({ task: MANUAL_TASK });

  const result = await createManualSession(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "duration",
      duration: "1h 30m",
    },
    {
      timezone: "UTC",
      nowIso: "2026-04-21T12:00:00.000Z",
      supabase: mock.supabase,
    },
  );

  assert.equal(result.errorMessage, null);
  assert.equal(mock.insertedSessions[0]?.started_at, "2026-04-21T10:30:00.000Z");
  assert.equal(mock.insertedSessions[0]?.ended_at, "2026-04-21T12:00:00.000Z");
  assert.equal(mock.insertedSessions[0]?.duration_seconds, 5400);
});

test("createManualSession converts owner-local wall times through the owner timezone", async () => {
  const mock = createManualSessionSupabaseMock({ task: MANUAL_TASK });

  const result = await createManualSession(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "times",
      startTime: "09:00",
      endTime: "10:30",
    },
    {
      timezone: "America/Los_Angeles",
      nowIso: "2026-04-21T20:00:00.000Z",
      supabase: mock.supabase,
    },
  );

  assert.equal(result.errorMessage, null);
  // April in Los Angeles is PDT (UTC-7).
  assert.equal(mock.insertedSessions[0]?.started_at, "2026-04-21T16:00:00.000Z");
  assert.equal(mock.insertedSessions[0]?.ended_at, "2026-04-21T17:30:00.000Z");
});

test("createManualSession duration mode ends at the current local time in the owner timezone", async () => {
  const mock = createManualSessionSupabaseMock({ task: MANUAL_TASK });

  const result = await createManualSession(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "duration",
      duration: "90m",
    },
    {
      timezone: "America/Los_Angeles",
      // 12:00 PDT on the selected date.
      nowIso: "2026-04-21T19:00:00.000Z",
      supabase: mock.supabase,
    },
  );

  assert.equal(result.errorMessage, null);
  assert.equal(mock.insertedSessions[0]?.started_at, "2026-04-21T17:30:00.000Z");
  assert.equal(mock.insertedSessions[0]?.ended_at, "2026-04-21T19:00:00.000Z");
});

test("createManualSession splits a duration that crosses local midnight", async () => {
  const mock = createManualSessionSupabaseMock({ task: MANUAL_TASK });

  const result = await createManualSession(
    {
      taskId: "task-1",
      date: "2026-08-11",
      mode: "duration",
      duration: "90m",
    },
    {
      timezone: "UTC",
      nowIso: "2026-08-11T00:30:00.000Z",
      supabase: mock.supabase,
    },
  );

  assert.equal(result.errorMessage, null);
  assert.deepEqual(
    mock.insertedSessions.map((row) => ({
      started_at: row.started_at,
      ended_at: row.ended_at,
      duration_seconds: row.duration_seconds,
    })),
    [
      {
        started_at: "2026-08-10T23:00:00.000Z",
        ended_at: "2026-08-11T00:00:00.000Z",
        duration_seconds: 3600,
      },
      {
        started_at: "2026-08-11T00:00:00.000Z",
        ended_at: "2026-08-11T00:30:00.000Z",
        duration_seconds: 1800,
      },
    ],
  );
});

test("createManualSession splits a three-day duration into one row per local day", async () => {
  const mock = createManualSessionSupabaseMock({ task: MANUAL_TASK });

  const result = await createManualSession(
    {
      taskId: "task-1",
      date: "2026-08-13",
      mode: "duration",
      duration: "54h",
    },
    {
      timezone: "UTC",
      nowIso: "2026-08-13T12:00:00.000Z",
      supabase: mock.supabase,
    },
  );

  assert.equal(result.errorMessage, null);
  assert.equal(mock.insertedSessions.length, 3);
  assert.deepEqual(
    mock.insertedSessions.map((row) => [row.started_at, row.ended_at]),
    [
      ["2026-08-11T06:00:00.000Z", "2026-08-12T00:00:00.000Z"],
      ["2026-08-12T00:00:00.000Z", "2026-08-13T00:00:00.000Z"],
      ["2026-08-13T00:00:00.000Z", "2026-08-13T12:00:00.000Z"],
    ],
  );
  // Consecutive rows share exact boundaries: no double count, no gap.
  for (let index = 1; index < mock.insertedSessions.length; index += 1) {
    assert.equal(
      mock.insertedSessions[index].started_at,
      mock.insertedSessions[index - 1].ended_at,
    );
  }
  assert.equal(
    mock.insertedSessions.reduce(
      (sum, row) => sum + Number(row.duration_seconds),
      0,
    ),
    54 * 3600,
  );
  assert(
    mock.insertedSessions.every((row) => Number(row.duration_seconds) > 0),
    "no segment may carry a negative or zero duration",
  );
});

test("manual session validation still keeps explicit times inside the selected date", () => {
  const result = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-08-11",
      mode: "times",
      startTime: "23:00",
      endTime: "00:30",
    },
    { timezone: "UTC", nowIso: "2026-08-12T12:00:00.000Z" },
  );

  assert.equal(result.errorMessage, "End time must be after the start time.");
});

test("createManualSession never trusts a client-supplied duration", async () => {
  const mock = createManualSessionSupabaseMock({ task: MANUAL_TASK });

  await createManualSession(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "times",
      startTime: "09:00",
      endTime: "10:30",
      durationSeconds: 1,
    } as never,
    {
      timezone: "UTC",
      nowIso: "2026-04-21T12:00:00.000Z",
      supabase: mock.supabase,
    },
  );

  assert.equal(mock.insertedSessions[0]?.duration_seconds, 5400);
});

test("manual session validation rejects reversed and zero-length times", () => {
  const reversed = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "times",
      startTime: "10:00",
      endTime: "09:00",
    },
    { timezone: "UTC", nowIso: "2026-04-21T12:00:00.000Z" },
  );
  assert.equal(reversed.errorMessage, "End time must be after the start time.");

  const zero = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "times",
      startTime: "10:00",
      endTime: "10:00",
    },
    { timezone: "UTC", nowIso: "2026-04-21T12:00:00.000Z" },
  );
  assert.equal(zero.errorMessage, "End time must be after the start time.");
});

test("manual session validation rejects future ends beyond the tolerance", () => {
  const nowIso = "2026-04-21T12:00:00.000Z";
  const justInside = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "times",
      startTime: "11:00",
      endTime: "12:02",
    },
    { timezone: "UTC", nowIso },
  );
  assert.equal(justInside.errorMessage, null);

  const outside = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "times",
      startTime: "11:00",
      endTime: "12:03",
    },
    { timezone: "UTC", nowIso },
  );
  assert.equal(outside.errorMessage, "End time cannot be in the future.");
  assert.equal(MANUAL_SESSION_FUTURE_TOLERANCE_SECONDS, 120);
});

test("manual session validation rejects invalid durations and reversed shorthand days", () => {
  const invalid = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "duration",
      duration: "0m",
    },
    { timezone: "UTC", nowIso: "2026-04-21T12:00:00.000Z" },
  );
  assert.equal(invalid.errorMessage, "Enter a duration such as 45m, 1h 30m, or 90m.");

  // At 00:30 local, a 90-minute duration reaches back onto the previous local
  // day. That is now allowed: persistence splits it into one row per day.
  const beforeDay = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "duration",
      duration: "90m",
    },
    { timezone: "UTC", nowIso: "2026-04-21T00:30:00.000Z" },
  );
  assert.equal(beforeDay.errorMessage, null);
  assert.equal(beforeDay.data?.startedAtIso, "2026-04-20T23:00:00.000Z");
  assert.equal(beforeDay.data?.endedAtIso, "2026-04-21T00:30:00.000Z");
});

test("manual session validation rejects unparseable input", () => {
  const badDate = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-02-30",
      mode: "times",
      startTime: "09:00",
      endTime: "10:00",
    },
    { timezone: "UTC", nowIso: "2026-04-21T12:00:00.000Z" },
  );
  assert.equal(badDate.errorMessage, "Choose a valid date.");

  const badTime = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "times",
      startTime: "9am",
      endTime: "10:00",
    },
    { timezone: "UTC", nowIso: "2026-04-21T12:00:00.000Z" },
  );
  assert.equal(badTime.errorMessage, "Start time must be a valid HH:MM value.");

  const missingTask = validateManualTimerSessionInput(
    {
      taskId: " ",
      date: "2026-04-21",
      mode: "times",
      startTime: "09:00",
      endTime: "10:00",
    },
    { timezone: "UTC", nowIso: "2026-04-21T12:00:00.000Z" },
  );
  assert.equal(missingTask.errorMessage, "Select a task before logging a session.");
});

test("createManualSession rejects archived, completed and canceled tasks without inserting", async () => {
  for (const [task, expectedError] of [
    [
      { id: "task-1", status: "in_progress", archived_at: "2026-04-20T00:00:00.000Z" },
      "Archived tasks cannot receive logged sessions.",
    ],
    [
      { id: "task-1", status: "done", archived_at: null },
      "Completed tasks cannot receive logged sessions.",
    ],
    [
      { id: "task-1", status: "canceled", archived_at: null },
      "Canceled tasks cannot receive logged sessions.",
    ],
  ] as const) {
    const mock = createManualSessionSupabaseMock({ task });

    const result = await createManualSession(
      {
        taskId: "task-1",
        date: "2026-04-21",
        mode: "times",
        startTime: "09:00",
        endTime: "10:00",
      },
      {
        timezone: "UTC",
        nowIso: "2026-04-21T12:00:00.000Z",
        supabase: mock.supabase,
      },
    );

    assert.equal(result.errorMessage, expectedError);
    assert.deepEqual(mock.insertedSessions, []);
  }
});

test("createManualSession reports a missing task and fails closed without identity", async () => {
  const missing = createManualSessionSupabaseMock({ task: null });
  const missingResult = await createManualSession(
    {
      taskId: "task-missing",
      date: "2026-04-21",
      mode: "times",
      startTime: "09:00",
      endTime: "10:00",
    },
    {
      timezone: "UTC",
      nowIso: "2026-04-21T12:00:00.000Z",
      supabase: missing.supabase,
    },
  );
  assert.equal(missingResult.errorMessage, "Task was not found or is no longer available.");
  assert.deepEqual(missing.insertedSessions, []);

  const anonymous = createManualSessionSupabaseMock({
    task: MANUAL_TASK,
    authUser: null,
  });
  const anonymousResult = await createManualSession(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "times",
      startTime: "09:00",
      endTime: "10:00",
    },
    {
      timezone: "UTC",
      nowIso: "2026-04-21T12:00:00.000Z",
      supabase: anonymous.supabase,
    },
  );
  assert.equal(
    anonymousResult.errorMessage,
    "Your session expired. Sign in again to log a session.",
  );
  assert.deepEqual(anonymous.insertedSessions, []);
});

test("createManualSession surfaces an insert failure without claiming success", async () => {
  const mock = createManualSessionSupabaseMock({
    task: MANUAL_TASK,
    insertError: { code: "PGRST301", message: "JWT expired" },
  });

  const result = await createManualSession(
    {
      taskId: "task-1",
      date: "2026-04-21",
      mode: "times",
      startTime: "09:00",
      endTime: "10:00",
    },
    {
      timezone: "UTC",
      nowIso: "2026-04-21T12:00:00.000Z",
      supabase: mock.supabase,
    },
  );

  assert.equal(result.errorMessage, "Unable to log this session right now.");
});

test("manual duration mode refuses an unbounded multi-day span", () => {
  const withinLimit = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-08-31",
      mode: "duration",
      duration: "744h",
    },
    { timezone: "UTC", nowIso: "2026-08-31T12:00:00.000Z" },
  );
  assert.equal(withinLimit.errorMessage, null);

  const beyondLimit = validateManualTimerSessionInput(
    {
      taskId: "task-1",
      date: "2026-08-31",
      mode: "duration",
      duration: "745h",
    },
    { timezone: "UTC", nowIso: "2026-08-31T12:00:00.000Z" },
  );
  assert.equal(beyondLimit.errorMessage, "Sessions can span at most 31 days.");
});

type MockHistoryRow = {
  id: string;
  task_id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  handoff_note?: string | null;
  tasks?: { id: string; title: string; projects: { name: string } | null } | null;
};

function createHistorySupabaseMock(
  rows: MockHistoryRow[],
  options: { error?: { code: string; message: string } } = {},
) {
  const selectColumns: string[] = [];
  const pageSizes: number[] = [];

  const supabase = {
    from(table: string) {
      assert.equal(table, "task_sessions");
      let columns = "";
      const filters = {
        endedNotNull: false,
        startedGte: null as string | null,
        startedLt: null as string | null,
        afterId: null as string | null,
        limit: 0,
      };

      const execute = () => {
        if (options.error) return { data: null, error: options.error };
        let data = rows.filter((row) => {
          if (filters.endedNotNull && row.ended_at === null) return false;
          if (filters.startedGte && !(Date.parse(row.started_at) >= Date.parse(filters.startedGte))) {
            return false;
          }
          if (filters.startedLt && !(Date.parse(row.started_at) < Date.parse(filters.startedLt))) {
            return false;
          }
          if (filters.afterId !== null && !(row.id > filters.afterId)) return false;
          return true;
        });
        data = [...data].sort((left, right) => left.id.localeCompare(right.id));
        pageSizes.push(filters.limit);
        return { data: data.slice(0, filters.limit), error: null };
      };

      const query = {
        select(value: string) {
          columns = value;
          selectColumns.push(value);
          return query;
        },
        not(column: string, operator: string, value: null) {
          assert.equal(column, "ended_at");
          assert.equal(operator, "is");
          assert.equal(value, null);
          filters.endedNotNull = true;
          return query;
        },
        gte(column: string, value: string) {
          assert.equal(column, "started_at");
          filters.startedGte = value;
          return query;
        },
        lt(column: string, value: string) {
          assert.equal(column, "started_at");
          filters.startedLt = value;
          return query;
        },
        gt(column: string, value: string) {
          assert.equal(column, "id");
          filters.afterId = value;
          return query;
        },
        order(column: string, orderOptions: { ascending: boolean }) {
          assert.equal(column, "id");
          assert.equal(orderOptions.ascending, true);
          return query;
        },
        limit(value: number) {
          filters.limit = value;
          return query;
        },
        then<TResult>(
          onFulfilled?: ((value: unknown) => TResult) | null,
          onRejected?: ((reason: unknown) => TResult) | null,
        ) {
          assert.match(columns, /handoff_note/);
          return Promise.resolve(execute()).then(onFulfilled, onRejected);
        },
      };
      return query;
    },
  };

  return { supabase: supabase as never, selectColumns, pageSizes };
}

test("history read maps completed rows with their task, project and latest note", async () => {
  const mock = createHistorySupabaseMock([
    {
      id: "0001",
      task_id: "task-1",
      started_at: "2026-09-21T09:00:00.000Z",
      ended_at: "2026-09-21T10:00:00.000Z",
      duration_seconds: 3600,
      handoff_note: "Continue with the review.",
      tasks: { id: "task-1", title: "Ship it", projects: { name: "LIFE" } },
    },
    {
      id: "0002",
      task_id: "task-1",
      started_at: "2026-09-22T09:00:00.000Z",
      ended_at: "2026-09-22T09:30:00.000Z",
      duration_seconds: 1800,
      handoff_note: null,
      tasks: { id: "task-1", title: "Ship it", projects: null },
    },
    {
      id: "0003",
      task_id: "task-2",
      started_at: "2026-09-23T09:00:00.000Z",
      ended_at: "2026-09-23T09:00:00.000Z",
      duration_seconds: 0,
      handoff_note: null,
      tasks: null,
    },
    {
      // Still open: history must not include it.
      id: "0004",
      task_id: "task-2",
      started_at: "2026-09-23T10:00:00.000Z",
      ended_at: null,
      duration_seconds: null,
    },
    {
      // Unparseable start cannot be filed under a local day.
      id: "0005",
      task_id: "task-2",
      started_at: "not-a-date",
      ended_at: "2026-09-23T11:00:00.000Z",
      duration_seconds: 60,
    },
  ]);

  const result = await getTimerHistorySessions({
    supabase: mock.supabase,
    nowIso: "2026-09-24T00:00:00.000Z",
  });

  assert.equal(result.errorMessage, null);
  assert.deepEqual(
    result.data?.map((row) => ({
      id: row.id,
      taskTitle: row.taskTitle,
      projectName: row.projectName,
      durationSeconds: row.durationSeconds,
      handoffNote: row.handoffNote,
    })),
    [
      {
        id: "0003",
        taskTitle: "Untitled task",
        projectName: "Unknown project",
        durationSeconds: 0,
        handoffNote: null,
      },
      {
        id: "0002",
        taskTitle: "Ship it",
        projectName: "Unknown project",
        durationSeconds: 1800,
        handoffNote: null,
      },
      {
        id: "0001",
        taskTitle: "Ship it",
        projectName: "LIFE",
        durationSeconds: 3600,
        handoffNote: "Continue with the review.",
      },
    ],
  );
});

test("history read applies the view window and pages past the page cap", async () => {
  const rows = Array.from({ length: 501 }, (_, index) => ({
    id: String(index).padStart(4, "0"),
    task_id: "task-1",
    started_at: "2026-09-22T09:00:00.000Z",
    ended_at: "2026-09-22T09:01:00.000Z",
    duration_seconds: 60,
    handoff_note: null,
    tasks: { id: "task-1", title: "Ship it", projects: { name: "LIFE" } },
  }));
  const mock = createHistorySupabaseMock(rows);

  const result = await getTimerHistorySessions({
    supabase: mock.supabase,
    window: {
      startIso: "2026-09-22T00:00:00.000Z",
      endIso: "2026-09-23T00:00:00.000Z",
    },
  });

  assert.equal(result.data?.length, 501);
  assert.deepEqual(mock.pageSizes, [500, 500]);
});

test("history read reports a dependency failure instead of partial rows", async () => {
  const mock = createHistorySupabaseMock([], {
    error: { code: "57014", message: "canceling statement" },
  });

  const result = await getTimerHistorySessions({ supabase: mock.supabase });

  assert.equal(result.data, null);
  assert.equal(result.errorMessage, "Failed to load timer history.");
});

test("parseStartedEarlierOffsetMinutes enforces the 0/15/30/60 allowlist", () => {
  assert.equal(parseStartedEarlierOffsetMinutes(null), 0);
  assert.equal(parseStartedEarlierOffsetMinutes(""), 0);
  assert.equal(parseStartedEarlierOffsetMinutes("0"), 0);
  assert.equal(parseStartedEarlierOffsetMinutes("15"), 15);
  assert.equal(parseStartedEarlierOffsetMinutes("30"), 30);
  assert.equal(parseStartedEarlierOffsetMinutes("60"), 60);
  assert.equal(parseStartedEarlierOffsetMinutes(15), 15);
  assert.equal(parseStartedEarlierOffsetMinutes("45"), null);
  assert.equal(parseStartedEarlierOffsetMinutes("-15"), null);
  assert.equal(parseStartedEarlierOffsetMinutes("15.5"), null);
  assert.equal(parseStartedEarlierOffsetMinutes("abc"), null);
});

test("startTimerForTask rejects an invalid startedAt offset", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "todo", archived_at: null },
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    startedAtOffsetMinutes: 20,
  });

  assert.equal(result.errorMessage, INVALID_STARTED_EARLIER_MESSAGE);
  assert.equal(mock.insertedSessions.length, 0);
});

test("startTimerForTask backdates the start by the allowed offset from the server clock", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "todo", archived_at: null },
    allSessions: [],
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    startedAtOffsetMinutes: 15,
  });

  assert.equal(result.errorMessage, null);
  assert.deepEqual(mock.insertedSessions, [
    { task_id: "task-1", started_at: "2026-04-21T09:45:00.000Z" },
  ]);
});

test("startTimerForTask keeps default offset 0 byte-for-byte with the server clock", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "todo", archived_at: null },
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00Z",
    startedAtOffsetMinutes: 0,
  });

  assert.equal(result.errorMessage, null);
  assert.deepEqual(mock.insertedSessions, [
    { task_id: "task-1", started_at: "2026-04-21T10:00:00Z" },
  ]);
});

test("startTimerForTask rejects a backdated start that overlaps an existing owner session", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "todo", archived_at: null },
    allSessions: [
      {
        id: "session-old",
        task_id: "task-other",
        started_at: "2026-04-21T09:40:00.000Z",
        ended_at: "2026-04-21T09:50:00.000Z",
        duration_seconds: 600,
      },
    ],
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    startedAtOffsetMinutes: 15,
  });

  assert.equal(result.errorMessage, OVERLAPPING_START_TIME_MESSAGE);
  assert.equal(mock.insertedSessions.length, 0);
});

test("startTimerForTask allows a backdated start exactly at the previous session end", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-1", status: "todo", archived_at: null },
    allSessions: [
      {
        id: "session-old",
        task_id: "task-other",
        started_at: "2026-04-21T09:00:00.000Z",
        ended_at: "2026-04-21T09:45:00.000Z",
        duration_seconds: 2700,
      },
    ],
  });

  const result = await startTimerForTask("task-1", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    startedAtOffsetMinutes: 15,
  });

  assert.equal(result.errorMessage, null);
  assert.deepEqual(mock.insertedSessions, [
    { task_id: "task-1", started_at: "2026-04-21T09:45:00.000Z" },
  ]);
});

test("startTimerForTask rejects a backdated switch before finalizing the active session", async () => {
  const mock = createTimerStartSupabaseMock({
    task: { id: "task-new", status: "todo", archived_at: null },
    openSessions: [
      {
        id: "session-open",
        task_id: "task-old",
        started_at: "2026-04-21T09:50:00.000Z",
        ended_at: null,
        duration_seconds: null,
      },
    ],
  });

  const result = await startTimerForTask("task-new", {
    supabase: mock.supabase,
    nowIso: "2026-04-21T10:00:00.000Z",
    switchFromActive: true,
    startedAtOffsetMinutes: 15,
  });

  assert.equal(result.errorMessage, OVERLAPPING_START_TIME_MESSAGE);
  assert.deepEqual(mock.finalizedSessions, []);
  assert.equal(mock.insertedSessions.length, 0);
});

test("getLatestStoppedSessionSummary reads one latest closed session for the owner", async () => {
  const calls: string[] = [];
  const row = {
    task_id: "task-1",
    ended_at: "2026-04-21T09:45:00.000Z",
    tasks: { title: "Ship reminders", status: "in_progress", archived_at: null },
  };
  const supabase = {
    from(table: string) {
      assert.equal(table, "task_sessions");
      return {
        select(columns: string) {
          assert.equal(columns, "task_id, ended_at, tasks(title, status, archived_at)");
          const chain = {
            not(column: string, operator: string, value: null) {
              assert.deepEqual([column, operator, value], ["ended_at", "is", null]);
              calls.push("not:ended_at");
              return chain;
            },
            eq(column: string, value: string) {
              calls.push(`eq:${column}=${value}`);
              return chain;
            },
            order(column: string, options: { ascending: boolean }) {
              assert.deepEqual([column, options.ascending], ["ended_at", false]);
              calls.push("order:ended_at:desc");
              return chain;
            },
            limit(count: number) {
              assert.equal(count, 1);
              calls.push("limit:1");
              return chain;
            },
            async maybeSingle() {
              calls.push("maybeSingle");
              return { data: row, error: null };
            },
          };
          return chain;
        },
      };
    },
  };

  const result = await getLatestStoppedSessionSummary({
    supabase: supabase as never,
    ownerUserId: "owner-1",
  });

  assert.equal(result.errorMessage, null);
  assert.deepEqual(result.data, {
    taskId: "task-1",
    taskTitle: "Ship reminders",
    endedAt: "2026-04-21T09:45:00.000Z",
    continueCandidate: { taskId: "task-1", taskTitle: "Ship reminders" },
  });
  assert.deepEqual(calls, [
    "not:ended_at",
    "eq:owner_user_id=owner-1",
    "order:ended_at:desc",
    "limit:1",
    "maybeSingle",
  ]);
});

test("getLatestStoppedSessionSummary omits Continue for non-startable tasks", async () => {
  for (const task of [
    { title: "Done task", status: "done", archived_at: null },
    { title: "Review task", status: "review", archived_at: null },
    { title: "Archived task", status: "todo", archived_at: "2026-04-20T00:00:00.000Z" },
  ]) {
    const supabase = {
      from() {
        const chain = {
          select() {
            return chain;
          },
          not() {
            return chain;
          },
          eq() {
            return chain;
          },
          order() {
            return chain;
          },
          limit() {
            return chain;
          },
          async maybeSingle() {
            return {
              data: {
                task_id: "task-1",
                ended_at: "2026-04-21T09:45:00.000Z",
                tasks: task,
              },
              error: null,
            };
          },
        };
        return chain;
      },
    };

    const result = await getLatestStoppedSessionSummary({
      supabase: supabase as never,
      ownerUserId: "owner-1",
    });

    assert.equal(result.data?.taskTitle, task.title);
    assert.equal(result.data?.continueCandidate, null);
  }
});

test("getLatestStoppedSessionSummary returns errors without throwing", async () => {
  const supabase = {
    from() {
      const chain = {
        select() {
          return chain;
        },
        not() {
          return chain;
        },
        eq() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        async maybeSingle() {
          return { data: null, error: { message: "boom" } };
        },
      };
      return chain;
    },
  };

  const result = await getLatestStoppedSessionSummary({
    supabase: supabase as never,
    ownerUserId: "owner-1",
  });

  assert.equal(result.data, null);
  assert.equal(result.errorMessage, "Unable to load the latest stopped session.");
});
