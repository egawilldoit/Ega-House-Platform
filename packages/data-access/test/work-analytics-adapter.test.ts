import assert from "node:assert/strict";
import test from "node:test";

import { createAuthenticatedActor } from "@ega/application";
import type { WorkAnalyticsQuery, WorkDrilldownSliceQuery } from "@ega/application/analytics/ports";
import type { SupabaseClient } from "@supabase/supabase-js";

import { SupabaseWorkAnalyticsRepository } from "../src/analytics/work-adapter";

const ACTOR = createAuthenticatedActor("user-a");

type QueryResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
};

type Call = { table: string; steps: string[] };

/**
 * Minimal chainable fake. Each `from(table)` returns an independent query
 * object bound to that table, so parallel (Promise.all) reads resolve
 * deterministically by table name rather than call order.
 */
class FakeQuery {
  constructor(
    private readonly fake: FakeSupabase,
    private readonly entry: Call,
  ) {}

  select(columns: string) { this.entry.steps.push(`select:${columns}`); return this; }
  eq(column: string, value: unknown) { this.entry.steps.push(`eq:${column}=${String(value)}`); return this; }
  lt(column: string, value: unknown) { this.entry.steps.push(`lt:${column}=${String(value)}`); return this; }
  gte(column: string, value: unknown) { this.entry.steps.push(`gte:${column}=${String(value)}`); return this; }
  in(column: string, values: readonly unknown[]) {
    this.entry.steps.push(`in:${column}=${values.map(String).join(",")}`);
    return this;
  }
  or(value: string) { this.entry.steps.push(`or:${value}`); return this; }
  order(column: string, opts?: { ascending: boolean }) {
    this.entry.steps.push(`order:${column}:${String(opts?.ascending)}`);
    return this;
  }
  limit(n: number) { this.entry.steps.push(`limit:${n}`); return this; }
  then<TResult1, TResult2>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.fake.nextResult(this.entry.table)).then(onfulfilled, onrejected);
  }
}

class FakeSupabase {
  public calls: Call[] = [];
  private readonly byTable: Map<string, QueryResult[]>;

  constructor(resultsByTable: Record<string, QueryResult> = {}) {
    this.byTable = new Map(
      Object.entries(resultsByTable).map(([table, result]) => [table, [result]]),
    );
  }

  nextResult(table: string): QueryResult {
    const queue = this.byTable.get(table);
    if (queue && queue.length > 0) return queue.shift()!;
    return { data: [], error: null };
  }

  from(table: string) {
    const entry: Call = { table, steps: [] };
    this.calls.push(entry);
    return new FakeQuery(this, entry) as unknown as SupabaseClient;
  }
}

function repo(fake: FakeSupabase) {
  return new SupabaseWorkAnalyticsRepository(fake as unknown as SupabaseClient);
}

const QUERY: WorkAnalyticsQuery = {
  range: "30d",
  actor: "owner",
  timezone: "UTC",
  startUtcIso: "2026-05-17T00:00:00.000Z",
  endUtcIso: "2026-06-16T00:00:00.000Z",
  previousStartUtcIso: "2026-04-17T00:00:00.000Z",
  startDate: "2026-05-17",
  endDateExclusive: "2026-06-16",
  nowIso: "2026-06-15T12:00:00.000Z",
};

test("listWorkAnalyticsData owner-scopes every table and bounds sessions by the window index range", async () => {
  const fake = new FakeSupabase();
  const result = await repo(fake).listWorkAnalyticsData(ACTOR, QUERY);
  assert.equal(result.ok, true);
  assert.equal(fake.calls.length, 8);
  for (const call of fake.calls) {
    assert.ok(
      call.steps.includes("eq:owner_user_id=user-a"),
      `${call.table} missing owner filter: ${call.steps.join(",")}`,
    );
  }
  const sessions = fake.calls.find((c) => c.table === "task_sessions");
  assert.ok(sessions?.steps.some((s) => s.startsWith("lt:started_at=2026-06-16")), sessions?.steps.join(","));
  assert.ok(sessions?.steps.some((s) => s.startsWith("or:ended_at.is.null,ended_at.gte.2026-04-17")), sessions?.steps.join(","));
  assert.ok(sessions?.steps.includes("eq:actor_kind=owner"));
  assert.ok(sessions?.steps.includes("limit:5000"));
  const events = fake.calls.find((c) => c.table === "task_status_events");
  assert.ok(events?.steps.includes("in:to_status=done,complete,completed"), events?.steps.join(","));
  const blocks = fake.calls.find((c) => c.table === "daily_work_blocks");
  assert.ok(blocks?.steps.includes("eq:kind=core"));
  const tasks = fake.calls.find((c) => c.table === "tasks");
  assert.ok(tasks?.steps.some((s) => s.startsWith("select:") && s.includes("archived_at")), tasks?.steps.join(","));
});

test("actor=all omits the actor_kind filter", async () => {
  const fake = new FakeSupabase();
  await repo(fake).listWorkAnalyticsData(ACTOR, { ...QUERY, actor: "all" });
  const sessions = fake.calls.find((c) => c.table === "task_sessions");
  assert.equal(sessions?.steps.some((s) => s.startsWith("eq:actor_kind=")), false);
});

test("query failures propagate as structured errors, never fake zero totals", async () => {
  const sessionsFail = new FakeSupabase({
    task_sessions: { data: null, error: { code: "42501", message: "permission denied" } },
  });
  const result = await repo(sessionsFail).listWorkAnalyticsData(ACTOR, QUERY);
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.error.code);

  // A failure in any single parallel read (not just sessions) propagates.
  const tasksFail = new FakeSupabase({
    tasks: { data: null, error: { code: "XX000", message: "boom" } },
  });
  const tasksResult = await repo(tasksFail).listWorkAnalyticsData(ACTOR, QUERY);
  assert.equal(tasksResult.ok, false);
});

const SESSION_ROWS = [
  {
    id: "s1", task_id: "t1", work_block_id: null,
    started_at: "2026-06-15T09:00:00.000Z", ended_at: "2026-06-15T10:00:00.000Z",
    duration_seconds: 3600, actor_kind: "owner",
  },
  {
    id: "s2", task_id: "t1", work_block_id: null,
    started_at: "2026-06-15T08:00:00.000Z", ended_at: "2026-06-15T08:30:00.000Z",
    duration_seconds: 1800, actor_kind: "owner",
  },
];

function drilldownFake(): FakeSupabase {
  return new FakeSupabase({
    task_sessions: { data: SESSION_ROWS, error: null },
    tasks: {
      data: [{ id: "t1", title: "Task One", project_id: "p1", goal_id: null, estimate_minutes: null, status: "todo", blocked_reason: null, due_date: null, created_at: "2026-06-01T00:00:00.000Z", archived_at: null }],
      error: null,
    },
    projects: { data: [{ id: "p1", name: "Alpha", area_id: null }], error: null },
    goals: { data: [], error: null },
    areas: { data: [], error: null },
  });
}

test("listWorkDrilldownSlice returns bounded day slice with hasMore", async () => {
  const query: WorkDrilldownSliceQuery = {
    window: QUERY,
    drilldown: { kind: "day", localDate: "2026-06-15" },
    limit: 1,
  };
  const limited = await repo(drilldownFake()).listWorkDrilldownSlice(ACTOR, query);
  assert.equal(limited.ok, true);
  if (limited.ok) {
    assert.equal(limited.value.rows.length, 1);
    assert.equal(limited.value.hasMore, true);
    assert.equal(limited.value.rows[0]?.taskTitle, "Task One");
    assert.equal(limited.value.rows[0]?.projectLabel, "Alpha");
  }

  const full = await repo(drilldownFake()).listWorkDrilldownSlice(ACTOR, {
    ...query,
    limit: 50,
  });
  assert.equal(full.ok, true);
  if (full.ok) {
    assert.equal(full.value.rows.length, 2);
    assert.equal(full.value.hasMore, false);
  }
});

test("listWorkDrilldownSlice filters heatmap cells by local hour", async () => {
  const query: WorkDrilldownSliceQuery = {
    window: QUERY,
    drilldown: { kind: "heatmapCell", dayOfWeek: 0, hour: 9 },
    limit: 50,
  };
  const result = await repo(drilldownFake()).listWorkDrilldownSlice(ACTOR, query);
  assert.equal(result.ok, true);
  if (result.ok) {
    // 2026-06-15 is a Monday; s1 runs 09:00-10:00 UTC, s2 runs 08:00-08:30.
    assert.deepEqual(result.value.rows.map((r) => r.id), ["s1"]);
  }
});


test("candidate cap signals possible additional matches even when the filtered slice is empty", async () => {
  const fake = new FakeSupabase({ task_sessions: { data: Array.from({ length: 2001 }, (_, i) => ({ ...SESSION_ROWS[0], id: String(i) })), error: null } });
  const result = await repo(fake).listWorkDrilldownSlice(ACTOR, { window: QUERY, drilldown: { kind: "day", localDate: "2026-06-14" }, limit: 50 });
  assert.equal(result.ok, true);
  if (result.ok) { assert.equal(result.value.rows.length, 0); assert.equal(result.value.hasMore, true); }
  assert.ok(fake.calls.find((c) => c.table === "task_sessions")?.steps.includes("limit:2001"));
});

test("includeCheckins=false skips daily_checkins and tolerates areas RLS failure (MCP workspace-only)", async () => {
  const fake = new FakeSupabase({
    areas: { data: null, error: { code: "42501", message: "permission denied for table areas" } },
  });
  const result = await repo(fake).listWorkAnalyticsData(ACTOR, { ...QUERY, includeCheckins: false });
  assert.equal(result.ok, true);
  assert.equal(fake.calls.some((c) => c.table === "daily_checkins"), false);
  assert.equal(fake.calls.some((c) => c.table === "personal_expenses"), false);
  if (result.ok) {
    assert.deepEqual(result.value.checkins, []);
    assert.deepEqual(result.value.areas, []);
  }

  // Direct-user reads (default) keep strict areas error propagation.
  const strictFake = new FakeSupabase({
    areas: { data: null, error: { code: "42501", message: "permission denied for table areas" } },
  });
  const strict = await repo(strictFake).listWorkAnalyticsData(ACTOR, QUERY);
  assert.equal(strict.ok, false);
  assert.equal(strictFake.calls.some((c) => c.table === "daily_checkins"), true);
});
