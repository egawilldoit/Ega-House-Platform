import assert from "node:assert/strict";
import test from "node:test";

import { createAuthenticatedActor } from "@ega/application";
import { resolveMoneyWindow } from "@ega/application/analytics/money-report";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  MONEY_DRILLDOWN_FETCH_LIMIT,
  MONEY_MOVEMENT_LIMIT,
  SupabaseMoneyAnalyticsRepository,
} from "../src/analytics/money-adapter";

const ACTOR = createAuthenticatedActor("owner");
const NOW = new Date("2026-06-15T12:00:00Z");
const WINDOW = resolveMoneyWindow({ mode: "calendar", now: NOW, timezone: "UTC" });
const TABLES = [
  "money_periods", "personal_expenses", "money_budget_plans", "money_day_closes",
  "money_coffee_visits", "money_coffee_visit_lines", "money_obligations",
];

type Result = {
  data: unknown[] | null;
  count: number | null;
  error: { code: string; message: string } | null;
};

type Call = { table: string; steps: string[] };
const empty: Result = { data: [], count: 0, error: null };

class FakeQuery {
  constructor(private readonly fake: FakeSupabase, private readonly call: Call) {}

  private step(method: string, ...args: unknown[]) {
    this.call.steps.push([method, ...args.map(String)].join(":"));
    return this;
  }

  select(columns: string, options: { count: string }) { return this.step("select", columns, options.count); }
  eq(column: string, value: unknown) { return this.step("eq", column, value); }
  neq(column: string, value: unknown) { return this.step("neq", column, value); }
  is(column: string, value: unknown) { return this.step("is", column, value); }
  gte(column: string, value: string) { return this.step("gte", column, value); }
  lt(column: string, value: string) { return this.step("lt", column, value); }
  lte(column: string, value: string) { return this.step("lte", column, value); }
  order(column: string) { return this.step("order", column); }
  limit(value: number) { return this.step("limit", value); }

  then<T, E>(
    resolve?: ((value: Result) => T | PromiseLike<T>) | null,
    reject?: ((reason: unknown) => E | PromiseLike<E>) | null,
  ) {
    return this.fake.result(this.call.table).then(resolve, reject);
  }
}

class FakeSupabase {
  readonly calls: Call[] = [];
  readonly started: string[] = [];

  constructor(
    private readonly results: Readonly<Record<string, Result>> = {},
    private readonly beforeResolve: Promise<void> = Promise.resolve(),
  ) {}

  from(table: string) {
    const call = { table, steps: [] };
    this.calls.push(call);
    return new FakeQuery(this, call);
  }

  async result(table: string): Promise<Result> {
    this.started.push(table);
    await this.beforeResolve;
    return this.results[table] ?? empty;
  }
}

function repo(fake: FakeSupabase) {
  return new SupabaseMoneyAnalyticsRepository(fake as unknown as SupabaseClient);
}

function rows(...data: unknown[]): Result {
  return { data, count: data.length, error: null };
}

function movement(id: string, category = "coffee", merchant: string | null = null) {
  return {
    id, kind: "expense", direction: "out", booking_date: "2026-06-10", amount_minor: 100,
    currency: "MAD", category, item_label: "Espresso", merchant, need_vs_want: "want",
    payment_method: "cash", purpose: "flexible", counts_in_daily: true, period_id: "p1", deleted_at: null,
  };
}

test("queries each analytics table in parallel with exact columns, ownership and bounded reads", async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const fake = new FakeSupabase({
    personal_expenses: rows(movement("m1")),
    money_budget_plans: rows({
      id: "b1", period_id: "p1", allocations: { coffee: 200, invalid_category: 100, bills: 0.1 },
      savings_target_minor: 5000, emergency_target_minor: 10000,
      coffee_weekly_spend_limit_minor: 300, coffee_weekly_visit_limit: 2,
    }),
    money_coffee_visit_lines: rows({ visit_id: "v1", expense_id: "m1" }),
  }, gate);
  const pending = repo(fake).listMoneyAnalyticsData(ACTOR, WINDOW);
  try {
    await Promise.resolve();
    assert.deepEqual(fake.started, TABLES);
  } finally {
    release();
  }
  const result = await pending;
  assert.ok(result.ok);
  assert.deepEqual(fake.calls.map((call) => call.table).sort(), [...TABLES].sort());
  for (const call of fake.calls) {
    assert.ok(call.steps.includes("eq:owner_user_id:owner"), call.table);
    assert.ok(call.steps[0]?.startsWith("select:") && call.steps[0]?.endsWith(":exact"), call.table);
    assert.ok(!call.steps[0]?.includes("*"), call.table);
    assert.ok(call.steps.some((step) => step.startsWith("limit:")), call.table);
  }
  const ledger = fake.calls.find((call) => call.table === "personal_expenses");
  assert.ok(ledger?.steps.includes("is:deleted_at:null"));
  assert.ok(ledger?.steps.includes("gte:booking_date:2026-04-17"));
  assert.ok(ledger?.steps.includes("lt:booking_date:2026-06-16"));
  assert.ok(ledger?.steps.includes(`limit:${MONEY_MOVEMENT_LIMIT + 1}`));
  assert.equal(result.value.movements[0]?.amountMinor, 100);
  assert.equal(result.value.movements[0]?.bookingDate, "2026-06-10");
  assert.equal(result.value.movements[0]?.deletedAtIso, null);
  assert.deepEqual(result.value.budgetPlans[0]?.allocations, { coffee: 200 });
  assert.deepEqual(result.value.coffeeVisitLines, [{ visitId: "v1", expenseId: "m1" }]);
  assert.equal(result.value.truncated, false);
});

test("each table error propagates through the parallel report result without leaking DB messages", async () => {
  for (const table of TABLES) {
    const fake = new FakeSupabase({ [table]: {
      data: null, count: null, error: { code: "42501", message: "internal DB text" },
    } });
    const result = await repo(fake).listMoneyAnalyticsData(ACTOR, WINDOW);
    assert.deepEqual(result, { ok: false, error: { code: "unknown" } }, table);
    assert.deepEqual(fake.started, TABLES);
  }
});

test("report detects one extra movement and lower PostgREST caps", async () => {
  for (const ledger of [
    rows(...Array.from({ length: MONEY_MOVEMENT_LIMIT + 1 }, (_, i) => movement(String(i)))),
    { data: [movement("m")], count: 2, error: null },
  ]) {
    const fake = new FakeSupabase({ personal_expenses: ledger });
    const result = await repo(fake).listMoneyAnalyticsData(ACTOR, WINDOW);
    assert.ok(result.ok);
    assert.equal(result.value.truncated, true);
    assert.equal(result.value.movements.length, Math.min(ledger.data?.length ?? 0, MONEY_MOVEMENT_LIMIT));
  }
});

test("drilldown bounds returned rows and aligns period selection, owner scope and ordering", async () => {
  const fake = new FakeSupabase({
    personal_expenses: rows(...Array.from({ length: 501 }, (_, i) => movement(String(i)))),
    money_periods: rows({
      id: "p1", start_date: "2026-06-01", end_date: "2026-06-30", active_date: "2026-06-15",
      timezone: "UTC", lifecycle: "tracking", initialization: "initialized", opening_movement_id: null,
    }),
  });
  const result = await repo(fake).listMoneyDrilldownSlice(ACTOR, {
    window: resolveMoneyWindow({ now: NOW, range: "3p" }), drilldown: { kind: "period", periodId: "p1" }, limit: 10000,
  });
  assert.ok(result.ok);
  assert.equal(result.value.rows.length, 500);
  assert.equal(result.value.hasMore, true);
  assert.ok(fake.calls[0]?.steps.includes("is:deleted_at:null"));
  assert.ok(fake.calls[0]?.steps.includes("eq:period_id:p1"));
  assert.ok(fake.calls[0]?.steps.includes("order:booking_date"));
  assert.ok(fake.calls[0]?.steps.includes("order:id"));
  assert.ok(fake.calls[1]?.steps.includes("limit:3"));
  assert.deepEqual(fake.calls.map((call) => call.steps.includes("eq:owner_user_id:owner")), [true, true]);
});

test("truncated merchant candidates signal more even when the bounded set has fewer matches than requested", async () => {
  const candidates = Array.from({ length: MONEY_DRILLDOWN_FETCH_LIMIT + 1 }, (_, index) => movement(
    String(index), "coffee", index % MONEY_DRILLDOWN_FETCH_LIMIT === 0 ? "Cafe" : "Other",
  ));
  const fake = new FakeSupabase({ personal_expenses: rows(...candidates) });
  const result = await repo(fake).listMoneyDrilldownSlice(ACTOR, {
    window: WINDOW, drilldown: { kind: "merchant", label: "Cafe" }, limit: 20,
  });
  assert.ok(result.ok);
  assert.deepEqual(result.value.rows.map((row) => row.id), ["0"]);
  assert.equal(result.value.hasMore, true);
  assert.ok(fake.calls[0]?.steps.includes(`limit:${MONEY_DRILLDOWN_FETCH_LIMIT + 1}`));
  assert.ok(fake.calls[0]?.steps.includes("eq:kind:expense"));
  assert.ok(fake.calls[0]?.steps.includes("is:deleted_at:null"));
  assert.equal(fake.calls.length, 1);
});

test("drilldown returns structured query errors", async () => {
  const fake = new FakeSupabase({
    personal_expenses: { data: null, count: null, error: { code: "42501", message: "details" } },
  });
  const result = await repo(fake).listMoneyDrilldownSlice(ACTOR, {
    window: WINDOW, drilldown: { kind: "week", weekStart: "2026-06-08" },
  });
  assert.deepEqual(result, { ok: false, error: { code: "unknown" } });
  assert.ok(fake.calls[0]?.steps.includes("gte:booking_date:2026-06-08"));
  assert.ok(fake.calls[0]?.steps.includes("lt:booking_date:2026-06-15"));
});
