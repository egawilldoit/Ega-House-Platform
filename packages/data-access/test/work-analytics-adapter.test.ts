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

/** Minimal chainable fake recording steps per table, queued results in order. */
class FakeSupabase {
  public calls: Array<{ table: string; steps: string[] }> = [];
  private current: { table: string; steps: string[] } | null = null;

  constructor(private readonly results: QueryResult[]) {}

  from(table: string) {
    const entry = { table, steps: [] as string[] };
    this.calls.push(entry);
    this.current = entry;
    return this as unknown as SupabaseClient;
  }

  select(columns: string) { this.current?.steps.push(`select:${columns}`); return this; }
  eq(column: string, value: unknown) { this.current?.steps.push(`eq:${column}=${String(value)}`); return this; }
  lt(column: string, value: unknown) { this.current?.steps.push(`lt:${column}=${String(value)}`); return this; }
  gte(column: string, value: unknown) { this.current?.steps.push(`gte:${column}=${String(value)}`); return this; }
  or(value: string) { this.current?.steps.push(`or:${value}`); return this; }
  order(column: string, opts?: { ascending: boolean }) {
    this.current?.steps.push(`order:${column}:${String(opts?.ascending)}`);
    return this;
  }
  limit(n: number) { this.current?.steps.push(`limit:${n}`); return this; }
  then<TResult1, TResult2>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    const result = this.results.shift();
    if (!result) throw new Error("No queued result for work analytics query");
    return Promise.resolve(result).then(onfulfilled, onrejected);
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

const emptyQueue: QueryResult[] = [
  { data: [], error: null }, // sessions
  { data: [], error: null }, // tasks
  { data: [], error: null }, // events
  { data: [], error: null }, // blocks
  { data: [], error: null }, // checkins
  { data: [], error: null }, // projects
  { data: [], error: null }, // goals
  { data: [], error: null }, // areas
];

test("listWorkAnalyticsData owner-scopes every table and bounds sessions by the window index range", async () => {
  const fake = new FakeSupabase([...emptyQueue]);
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
  assert.ok(events?.steps.includes("eq:to_status=completed"));
  const blocks = fake.calls.find((c) => c.table === "daily_work_blocks");
  assert.ok(blocks?.steps.includes("eq:kind=core"));
});

test("actor=all omits the actor_kind filter", async () => {
  const fake = new FakeSupabase([...emptyQueue]);
  await repo(fake).listWorkAnalyticsData(ACTOR, { ...QUERY, actor: "all" });
  const sessions = fake.calls.find((c) => c.table === "task_sessions");
  assert.equal(sessions?.steps.some((s) => s.startsWith("eq:actor_kind=")), false);
});

test("query failures propagate as structured errors, never fake zero totals", async () => {
  const fake = new FakeSupabase([{ data: null, error: { code: "42501", message: "permission denied" } }]);
  const result = await repo(fake).listWorkAnalyticsData(ACTOR, QUERY);
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.error.code);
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

function drilldownQueue(): QueryResult[] {
  return [
    { data: SESSION_ROWS, error: null }, // sessions
    { data: [{ id: "t1", title: "Task One", project_id: "p1", goal_id: null, estimate_minutes: null, status: "todo", blocked_reason: null, due_date: null, created_at: "2026-06-01T00:00:00.000Z" }], error: null }, // tasks
    { data: [{ id: "p1", name: "Alpha", area_id: null }], error: null }, // projects
    { data: [], error: null }, // goals
    { data: [], error: null }, // areas
  ];
}

test("listWorkDrilldownSlice returns bounded day slice with hasMore", async () => {
  const query: WorkDrilldownSliceQuery = {
    window: QUERY,
    drilldown: { kind: "day", localDate: "2026-06-15" },
    limit: 1,
  };
  const limited = await repo(new FakeSupabase(drilldownQueue())).listWorkDrilldownSlice(ACTOR, query);
  assert.equal(limited.ok, true);
  if (limited.ok) {
    assert.equal(limited.value.rows.length, 1);
    assert.equal(limited.value.hasMore, true);
    assert.equal(limited.value.rows[0]?.taskTitle, "Task One");
    assert.equal(limited.value.rows[0]?.projectLabel, "Alpha");
  }

  const full = await repo(new FakeSupabase(drilldownQueue())).listWorkDrilldownSlice(ACTOR, {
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
  const result = await repo(new FakeSupabase(drilldownQueue())).listWorkDrilldownSlice(ACTOR, query);
  assert.equal(result.ok, true);
  if (result.ok) {
    // 2026-06-15 is a Monday; s1 runs 09:00-10:00 UTC, s2 runs 08:00-08:30.
    assert.deepEqual(result.value.rows.map((r) => r.id), ["s1"]);
  }
});
