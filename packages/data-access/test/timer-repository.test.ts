import assert from "node:assert/strict";
import test from "node:test";

import { createAuthenticatedActor } from "@ega/application";
import type { SupabaseClient } from "@supabase/supabase-js";

import { SupabaseTimerSessionRepository, sanitizeSupabaseError } from "../src/index";

const ACTOR = createAuthenticatedActor("user-timer");

type QueryResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
};

class FakeTimerSupabase {
  constructor(private readonly results: QueryResult[], private readonly table = "task_sessions") {}

  from(table: string) {
    assert.equal(table, this.table);
    return new FakeTimerQueryBuilder(this);
  }

  nextResult(): QueryResult {
    const result = this.results.shift();
    if (!result) throw new Error("No queued result configured for this query.");
    return result;
  }
}

test("review tasks cannot start timers through the shared/native repository", async () => {
  const fake = new FakeTimerSupabase([{ data: { id: "task-review", title: "Review me",
    status: "review", archived_at: null }, error: null }], "tasks");
  const result = await timerRepository(fake).getStartableTask(ACTOR, { taskId: "task-review" });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.value, { eligible: false,
    reason: "Move this task to In progress before starting a timer.", taskTitle: "Review me" });
});

class FakeTimerQueryBuilder {
  private readonly steps: string[] = [];

  constructor(private readonly supabase: FakeTimerSupabase) {}

  select(columns: string) {
    this.steps.push(`select:${columns}`);
    return this;
  }

  eq(column: string, value: unknown) {
    this.steps.push(`eq:${column}=${String(value)}`);
    return this;
  }

  gt(column: string, value: unknown) {
    this.steps.push(`gt:${column}=${String(value)}`);
    return this;
  }

  lt(column: string, value: unknown) {
    this.steps.push(`lt:${column}=${String(value)}`);
    return this;
  }

  neq(column: string, value: unknown) {
    this.steps.push(`neq:${column}=${String(value)}`);
    return this;
  }

  or(expression: string) {
    this.steps.push(`or:${expression}`);
    return this;
  }

  is(column: string, value: null) {
    this.steps.push(`is:${column}=null`);
    assert.equal(value, null);
    return this;
  }

  not(column: string, operator: string, value: null) {
    this.steps.push(`not:${column}:${operator}:${value}`);
    return this;
  }

  order(column: string) {
    this.steps.push(`order:${column}`);
    return this;
  }

  limit(count: number) {
    this.steps.push(`limit:${count}`);
    return this;
  }

  insert(payload: unknown) {
    this.steps.push(`insert:${JSON.stringify(payload)}`);
    return this;
  }

  update(payload: unknown) {
    this.steps.push(`update:${JSON.stringify(payload)}`);
    return this;
  }

  single() {
    this.steps.push("single");
    return Promise.resolve(this.supabase.nextResult());
  }

  maybeSingle() {
    this.steps.push("maybeSingle");
    return Promise.resolve(this.supabase.nextResult());
  }

  then<TResult1, TResult2>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.supabase.nextResult()).then(onfulfilled, onrejected);
  }

  recordedSteps(): string[] {
    return [...this.steps];
  }
}

function timerRepository(fake: FakeTimerSupabase) {
  return new SupabaseTimerSessionRepository(fake as unknown as SupabaseClient);
}

test("summary reads every page with owner scope and an immutable-id cursor", async () => {
  const rows = Array.from({ length: 501 }, (_, index) => ({
    id: String(index).padStart(4, "0"), task_id: "task-1",
    started_at: "2026-08-10T10:00:00Z", ended_at: "2026-08-10T10:00:01Z",
    duration_seconds: 1, tasks: { title: "Focus" },
  }));
  const fake = new FakeTimerSupabase([
    { data: rows.slice(0, 500), error: null }, { data: rows.slice(500), error: null },
  ]);
  const queries: FakeTimerQueryBuilder[] = [];
  const from = fake.from.bind(fake);
  fake.from = table => { const query = from(table); queries.push(query); return query; };
  const result = await timerRepository(fake).listSummarySessions(ACTOR);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.length, 501);
  assert.equal(new Set(result.value.map(row => row.id)).size, 501);
  for (const query of queries) {
    assert.ok(query.recordedSteps().includes("eq:owner_user_id=user-timer"));
    assert.ok(query.recordedSteps().includes("order:id"));
    assert.ok(query.recordedSteps().includes("limit:500"));
  }
  assert.ok(queries[1].recordedSteps().includes("gt:id=0499"));
});

test("summary page failure fails closed instead of returning partial totals", async () => {
  const fake = new FakeTimerSupabase([
    { data: Array.from({ length: 500 }, (_, index) => ({ id: String(index) })), error: null },
    { data: null, error: { code: "PGRST301", message: "JWT expired" } },
  ]);
  const result = await timerRepository(fake).listSummarySessions(ACTOR);
  assert.deepEqual(result, { ok: false, error: { code: "unknown" } });
});

test("sanitizeSupabaseError maps 23505 and the open-session index name to conflict", () => {
  assert.deepEqual(sanitizeSupabaseError({ code: "23505" }), { code: "conflict" });
  assert.deepEqual(
    sanitizeSupabaseError(
      { message: 'duplicate key value violates unique constraint "task_sessions_owner_open_unique"' },
      { conflictMessageHint: "task_sessions_owner_open_unique" },
    ),
    { code: "conflict" },
  );
});

test("insertOpenSession reports a typed conflict when the unique index rejects a concurrent start", async () => {
  const fake = new FakeTimerSupabase([
    {
      data: null,
      error: {
        code: "23505",
        message:
          'duplicate key value violates unique constraint "task_sessions_owner_open_unique"',
      },
    },
  ]);

  const result = await timerRepository(fake).insertOpenSession(ACTOR, {
    taskId: "task-1",
    startedAtIso: "2026-08-22T10:00:00.000Z",
  });

  assert.equal(result.ok, false);
  if (!result.ok) assert.deepEqual(result.error, { code: "conflict" });
});

test("insertOpenSession keeps unknown failures untyped", async () => {
  const fake = new FakeTimerSupabase([
    { data: null, error: { code: "PGRST301", message: "JWT expired" } },
  ]);

  const result = await timerRepository(fake).insertOpenSession(ACTOR, {
    taskId: "task-1",
    startedAtIso: "2026-08-22T10:00:00.000Z",
  });

  assert.equal(result.ok, false);
  if (!result.ok) assert.deepEqual(result.error, { code: "unknown" });
});

test("listOpenSessions bounds the active-session read to the single-owner invariant", async () => {
  const fake = new FakeTimerSupabase([{ data: [], error: null }]);
  const builderCapture: FakeTimerQueryBuilder[] = [];
  const originalFrom = fake.from.bind(fake);
  fake.from = (table: string) => {
    const builder = originalFrom(table) as FakeTimerQueryBuilder;
    builderCapture.push(builder);
    return builder;
  };

  const result = await timerRepository(fake).listOpenSessions(ACTOR);

  assert.equal(result.ok, true);
  assert.deepEqual(builderCapture[0]?.recordedSteps(), [
    "select:id, task_id, started_at, ended_at, duration_seconds, tasks(title), work_block_id, handoff_note",
    "eq:owner_user_id=user-timer",
    "is:ended_at=null",
    "order:started_at",
    "limit:1",
  ]);
});

test("findSessionById scopes the exact id read by actor owner", async () => {
  const fake = new FakeTimerSupabase([
    {
      data: {
        id: "session-1",
        task_id: "task-1",
        started_at: "2026-08-22T10:00:00.000Z",
        ended_at: null,
        duration_seconds: null,
        tasks: { title: "Proof task" },
      },
      error: null,
    },
  ]);
  const builderCapture: FakeTimerQueryBuilder[] = [];
  const originalFrom = fake.from.bind(fake);
  fake.from = (table: string) => {
    const builder = originalFrom(table) as FakeTimerQueryBuilder;
    builderCapture.push(builder);
    return builder;
  };

  const result = await timerRepository(fake).findSessionById(ACTOR, {
    sessionId: "session-1",
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value?.id, "session-1");
    assert.equal(result.value?.endedAt, null);
  }
  assert.deepEqual(builderCapture[0]?.recordedSteps(), [
    "select:id, task_id, started_at, ended_at, duration_seconds, tasks(title), work_block_id, handoff_note",
    "eq:id=session-1",
    "eq:owner_user_id=user-timer",
    "maybeSingle",
  ]);
});

test("findSessionById returns null rather than leaking another owner's row", async () => {
  const fake = new FakeTimerSupabase([{ data: null, error: null }]);

  const result = await timerRepository(fake).findSessionById(ACTOR, {
    sessionId: "foreign-session",
  });

  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value, null);
});

test("findOverlappingSession uses half-open owner-scoped bounds and excludes the edited row", async () => {
  const fake = new FakeTimerSupabase([{ data: [], error: null }]);
  const builderCapture: FakeTimerQueryBuilder[] = [];
  const originalFrom = fake.from.bind(fake);
  fake.from = (table: string) => {
    const builder = originalFrom(table) as FakeTimerQueryBuilder;
    builderCapture.push(builder);
    return builder;
  };

  const result = await timerRepository(fake).findOverlappingSession(ACTOR, {
    startedAtIso: "2026-08-09T21:30:00.000Z",
    endedAtIso: "2026-08-09T23:30:00.000Z",
    excludeSessionId: "session-1",
  });

  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value, null);
  assert.deepEqual(builderCapture[0]?.recordedSteps(), [
    "select:id, task_id, started_at, ended_at, duration_seconds, tasks(title), work_block_id, handoff_note",
    "eq:owner_user_id=user-timer",
    "lt:started_at=2026-08-09T23:30:00.000Z",
    "or:ended_at.is.null,ended_at.gt.2026-08-09T21:30:00.000Z",
    "neq:id=session-1",
    "order:started_at",
    "limit:1",
  ]);
});

test("finalizeOpenSession is fenced to id, owner and ended_at IS NULL", async () => {
  const fake = new FakeTimerSupabase([{ data: [{ id: "session-1" }], error: null }]);
  const builderCapture: FakeTimerQueryBuilder[] = [];
  const originalFrom = fake.from.bind(fake);
  fake.from = (table: string) => {
    const builder = originalFrom(table) as FakeTimerQueryBuilder;
    builderCapture.push(builder);
    return builder;
  };

  const result = await timerRepository(fake).finalizeOpenSession(ACTOR, {
    sessionId: "session-1",
    endedAtIso: "2026-08-22T11:00:00.000Z",
    durationSeconds: 3600,
  });

  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value, true);
  assert.deepEqual(builderCapture[0]?.recordedSteps(), [
    'update:{"ended_at":"2026-08-22T11:00:00.000Z","duration_seconds":3600,"updated_at":"2026-08-22T11:00:00.000Z"}',
    "eq:id=session-1",
    "eq:owner_user_id=user-timer",
    "is:ended_at=null",
    "select:id",
  ]);
});

test("finalizeOpenSession reports false when the row is already ended", async () => {
  const fake = new FakeTimerSupabase([{ data: [], error: null }]);

  const result = await timerRepository(fake).finalizeOpenSession(ACTOR, {
    sessionId: "session-1",
    endedAtIso: "2026-08-22T11:00:00.000Z",
    durationSeconds: 3600,
  });

  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value, false);
});

test("insertOpenSession returns the mapped session row on success and scopes writes to the actor owner", async () => {
  const fake = new FakeTimerSupabase([
    {
      data: {
        id: "session-1",
        task_id: "task-1",
        started_at: "2026-08-22T10:00:00.000Z",
        ended_at: null,
        duration_seconds: null,
        tasks: { title: "Proof task" },
      },
      error: null,
    },
  ]);
  const builderCapture: FakeTimerQueryBuilder[] = [];
  const originalFrom = fake.from.bind(fake);
  fake.from = (table: string) => {
    const builder = originalFrom(table) as FakeTimerQueryBuilder;
    builderCapture.push(builder);
    return builder;
  };

  const result = await timerRepository(fake).insertOpenSession(ACTOR, {
    taskId: "task-1",
    startedAtIso: "2026-08-22T10:00:00.000Z",
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.id, "session-1");
    assert.equal(result.value.taskTitle, "Proof task");
    assert.equal(result.value.endedAt, null);
  }
  assert.deepEqual(builderCapture[0]?.recordedSteps(), [
    'insert:{"owner_user_id":"user-timer","task_id":"task-1","started_at":"2026-08-22T10:00:00.000Z"}',
    "select:id, task_id, started_at, ended_at, duration_seconds, tasks(title), work_block_id, handoff_note",
    "single",
  ]);
});


test("filtered history builds an owner-scoped overlap query and maps context", async () => {
  const steps: unknown[][] = [];
  const query = {
    select: (value: string) => { steps.push(["select", value]); return query; },
    eq: (column: string, value: unknown) => { steps.push(["eq", column, value]); return query; },
    is: (column: string, value: unknown) => { steps.push(["is", column, value]); return query; },
    lt: (column: string, value: unknown) => { steps.push(["lt", column, value]); return query; },
    or: (value: string) => { steps.push(["or", value]); return query; },
    order: (column: string, value: unknown) => { steps.push(["order", column, value]); return query; },
    limit: async (limit: number) => { steps.push(["limit", limit]); return { error: null, data: [{
      id: "s", task_id: "t", started_at: "2026-03-08T00:00:00Z", ended_at: "2026-03-08T00:01:00Z",
      duration_seconds: null, work_block_id: "block", handoff_note: "Continue here",
      tasks: { title: "Focus", project_id: "p", projects: { name: "Project" } },
    }] }; },
  };
  const repository = new SupabaseTimerSessionRepository({ from: () => query } as unknown as SupabaseClient);
  const result = await repository.listSessions(ACTOR, { limit: 10, includeClosed: true, projectId: "p", taskId: "t", startUtcIso: "2026-03-08T05:00:00Z", endUtcIso: "2026-03-09T04:00:00Z" });
  assert.deepEqual(steps.slice(1), [
    ["eq", "owner_user_id", ACTOR.userId], ["eq", "task_id", "t"], ["eq", "tasks.project_id", "p"],
    ["lt", "started_at", "2026-03-09T04:00:00Z"], ["or", "ended_at.is.null,ended_at.gte.2026-03-08T05:00:00Z"],
    ["order", "started_at", { ascending: false }], ["order", "id", { ascending: false }], ["limit", 10],
  ]);
  assert.match(String(steps[0][1]), /tasks!inner/);
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.value[0], { id: "s", taskId: "t", startedAt: "2026-03-08T00:00:00Z", endedAt: "2026-03-08T00:01:00Z", durationSeconds: 60, taskTitle: "Focus", projectId: "p", projectName: "Project", workBlockId: "block", handoffNote: "Continue here" });
});


test("history repository errors remain failures rather than empty success", async () => {
  const repository = timerRepository(new FakeTimerSupabase([{ data: null, error: { code: "08006", message: "connection failed" } }]));
  const result = await repository.listSessions(ACTOR, { limit: 25, includeClosed: false });
  assert.equal(result.ok, false);
});

function captureQueries(fake: FakeTimerSupabase) {
  const queries: FakeTimerQueryBuilder[] = [];
  const from = fake.from.bind(fake);
  fake.from = table => { const query = from(table); queries.push(query); return query; };
  return queries;
}

const CLOSED_ROW = { id: "closed", task_id: "task-1", started_at: "2026-08-09T23:00:00Z",
  ended_at: "2026-08-10T00:00:00Z", duration_seconds: 3600, handoff_note: "next" };
const SEGMENT = { startedAtIso: CLOSED_ROW.started_at, endedAtIso: CLOSED_ROW.ended_at, durationSeconds: 3600 };

test("past-session batch stamps operation identity only on first segment and writes only execution evidence", async () => {
  const fake = new FakeTimerSupabase([{ data: [CLOSED_ROW, { ...CLOSED_ROW, id: "second" }], error: null }]);
  const queries = captureQueries(fake);
  const result = await timerRepository(fake).insertCompletedSessions(ACTOR, {
    taskId: "task-1", segments: [SEGMENT, { ...SEGMENT, handoffNote: "next" }], mcpOperationId: "op", mcpClientId: "client",
  });
  assert.equal(result.ok, true);
  const insert = queries[0].recordedSteps().find(step => step.startsWith("insert:"))!;
  const rows = JSON.parse(insert.slice(7));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].mcp_operation_id, "op");
  assert.equal(rows[0].mcp_client_id, "client");
  assert.equal(rows[1].mcp_operation_id, undefined);
  assert.equal(rows[1].mcp_client_id, undefined);
  assert.ok(rows.every((row: Record<string, unknown>) => row.owner_user_id === ACTOR.userId && row.duration_seconds === 3600));
  assert.equal(queries.length, 1);
});

test("concurrent past-session operation collision replays exact owner and client without another batch", async () => {
  const fake = new FakeTimerSupabase([
    { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "task_sessions_mcp_operation_unique"' } },
    { data: CLOSED_ROW, error: null },
  ]);
  const queries = captureQueries(fake);
  const result = await timerRepository(fake).insertCompletedSessions(ACTOR, {
    taskId: "task-1", segments: [SEGMENT, SEGMENT], mcpOperationId: "op", mcpClientId: "client",
  });
  assert.equal(result.ok && result.value.id, "closed");
  for (const step of ["eq:owner_user_id=user-timer", "eq:mcp_operation_id=op", "eq:mcp_client_id=client"]) {
    assert.ok(queries[1].recordedSteps().includes(step));
  }
});

test("completed timing update is owner scoped, closed-row fenced, and preserves omitted handoff", async () => {
  for (const handoffNote of [undefined, null, "fixed"]) {
    const fake = new FakeTimerSupabase([{ data: CLOSED_ROW, error: null }]);
    const queries = captureQueries(fake);
    const result = await timerRepository(fake).updateCompletedSession(ACTOR, {
      ...SEGMENT, sessionId: "closed", updatedAtIso: "2026-08-10T12:00:00Z", ...(handoffNote !== undefined ? { handoffNote } : {}),
    });
    assert.equal(result.ok, true);
    const steps = queries[0].recordedSteps();
    assert.ok(steps.includes("eq:owner_user_id=user-timer"));
    assert.ok(steps.includes("eq:id=closed"));
    assert.ok(steps.includes("not:ended_at:is:null"));
    const payload = JSON.parse(steps.find(step => step.startsWith("update:"))!.slice(7));
    assert.equal(Object.hasOwn(payload, "handoff_note"), handoffNote !== undefined);
    assert.equal(payload.handoff_note, handoffNote);
    assert.deepEqual(Object.keys(payload).sort(), ["started_at", "ended_at", "duration_seconds", "updated_at", ...(handoffNote !== undefined ? ["handoff_note"] : [])].sort());
  }
});

test("retroactive eligibility allows review but rejects archived, completed, canceled and foreign tasks", async () => {
  for (const [status, archived_at, eligible] of [["review", null, true], ["completed", null, false], ["canceled", null, false], ["pending", "2026-01-01", false]] as const) {
    const fake = new FakeTimerSupabase([{ data: { id: "task", title: "Task", status, archived_at }, error: null }], "tasks");
    const queries = captureQueries(fake);
    const result = await timerRepository(fake).getLoggableTask(ACTOR, { taskId: "task" });
    assert.equal(result.ok && result.value?.eligible, eligible);
    assert.ok(queries[0].recordedSteps().includes("eq:owner_user_id=user-timer"));
  }
});

test("filtered history includes running sessions in the overlap window", async () => {
  const fake = new FakeTimerSupabase([{
    data: [{
      id: "running",
      task_id: "task-1",
      started_at: "2026-08-10T11:00:00.000Z",
      ended_at: null,
      duration_seconds: null,
      tasks: { title: "Running task", project_id: "p1", projects: { name: "Project" } },
    }],
    error: null,
  }]);
  const queries = captureQueries(fake);
  const result = await timerRepository(fake).listSessions(ACTOR, {
    limit: 500,
    includeClosed: true,
    startUtcIso: "2026-08-10T00:00:00.000Z",
    endUtcIso: "2026-08-11T00:00:00.000Z",
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.length, 1);
  assert.equal(result.value[0]?.id, "running");
  assert.equal(result.value[0]?.endedAt, null);
  const steps = queries[0]?.recordedSteps() ?? [];
  assert.ok(steps.includes("eq:owner_user_id=user-timer"));
  assert.ok(steps.includes("lt:started_at=2026-08-11T00:00:00.000Z"));
  assert.ok(steps.includes("or:ended_at.is.null,ended_at.gte.2026-08-10T00:00:00.000Z"));
  assert.ok(!steps.includes("is:ended_at=null"));
  assert.ok(steps.includes("limit:500"));
});
