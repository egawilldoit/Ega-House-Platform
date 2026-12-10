import assert from "node:assert/strict";
import test from "node:test";

import { createAuthenticatedActor } from "../src/auth/actor";
import { buildMoneyAnalyticsReport, filterMoneyDrilldownRows, loadMoneyAnalyticsReport, resolveMoneyWindow } from "../src/analytics/money-report";
import type { MoneyAnalyticsData, MoneyAnalyticsMovementRow, MoneyAnalyticsPeriodRow, MoneyDrilldownQuery } from "../src/analytics/ports";

const now = new Date("2026-06-15T12:00:00Z");
const calendar = resolveMoneyWindow({ mode: "calendar", now, timezone: "UTC" });
const periods = Array.from({ length: 7 }, (_, index): MoneyAnalyticsPeriodRow => {
  const startDate = `2026-${String(index + 1).padStart(2, "0")}-01`;
  return {
    id: `p${index + 1}`, startDate, endDate: startDate.replace(/01$/, "27"), activeDate: startDate,
    timezone: "UTC", lifecycle: index === 5 ? "tracking" : "ended", initialization: "initialized", openingMovementId: null,
  };
});

function movement(id: string, bookingDate: string, changes: Partial<MoneyAnalyticsMovementRow> = {}): MoneyAnalyticsMovementRow {
  return {
    id, bookingDate, kind: "expense", direction: "out", amountMinor: 101, currency: "MAD", category: "coffee",
    itemLabel: null, merchant: null, needVsWant: "want", paymentMethod: null, purpose: "flexible",
    countsInDaily: true, periodId: "p6", deletedAtIso: null, ...changes,
  };
}

const movements = [
  movement("opening", "2026-06-01", { kind: "opening", direction: "in", amountMinor: 50_000 }),
  movement("income", "2026-06-01", { kind: "income", direction: "in", amountMinor: 1_001 }),
  movement("coffee", "2026-06-09", { amountMinor: 303, merchant: "Cafe", paymentMethod: "cash" }),
  movement("coffee-two", "2026-06-10", { amountMinor: 201, itemLabel: "Espresso" }),
  movement("food", "2026-06-14", {
    amountMinor: 405, category: "groceries", needVsWant: "need", paymentMethod: "card", purpose: "fixed", countsInDaily: false,
  }),
  movement("saving", "2026-06-15", { kind: "savings_transfer", amountMinor: 333 }),
  movement("reconcile", "2026-06-15", { kind: "reconciliation_adjustment", direction: "in", amountMinor: 7 }),
  movement("deleted", "2026-06-10", { amountMinor: 50_000, deletedAtIso: "2026-06-11T12:00:00Z" }),
  movement("previous", "2026-05-15", { amountMinor: 111, periodId: "p5" }),
  movement("after", "2026-06-16"),
];

const data: MoneyAnalyticsData = {
  periods, movements, truncated: false,
  budgetPlans: [{
    id: "plan", periodId: "p6", allocations: { coffee: 500, transport: 50 },
    savingsTargetMinor: 666, emergencyTargetMinor: 1234, coffeeWeeklySpendLimitMinor: 499, coffeeWeeklyVisitLimit: 1,
  }],
  dayCloses: [
    { id: "c1", periodId: "p6", closeDate: "2026-06-09", snapshot: {
      currency: "MAD", dailyReference: { available: true, referenceMinor: 300 }, dailyIncludedSpendMinor: 303,
    }},
    { id: "c2", periodId: "p6", closeDate: "2026-06-10", snapshot: {
      currency: "MAD", dailyReference: { available: true, referenceMinor: 301 }, dailyIncludedSpendMinor: 201,
    }},
    { id: "c3", periodId: "p6", closeDate: "2026-06-11", snapshot: {
      currency: "MAD", dailyReference: { available: true, referenceMinor: "0" }, dailyIncludedSpendMinor: 0,
    }},
  ],
  coffeeVisits: [
    { id: "v1", localDate: "2026-06-09", timezone: "UTC", note: null },
    { id: "v2", localDate: "2026-06-10", timezone: "UTC", note: null },
    { id: "v3", localDate: "2026-06-18", timezone: "UTC", note: null },
  ],
  coffeeVisitLines: [
    { visitId: "v1", expenseId: "coffee" }, { visitId: "v2", expenseId: "coffee-two" },
    { visitId: "v2", expenseId: "deleted" }, { visitId: "v3", expenseId: "after" },
  ],
  obligations: ([
    ["paid", "2026-06-07", 410],
    ["pending", null, 200],
    ["pending", "2026-06-01", 150],
    ["waived", "2026-06-12", 500],
  ] as const).map(([state, dueDate, amountMinor], index) => ({
    id: `o${index}`, state, dueDate, amountMinor,
    kind: index % 2 ? "bill" : "subscription", description: "Test obligation",
    periodStart: "2026-05-01", periodEnd: "2026-06-30", category: null, purpose: null, paymentExpenseId: null,
  })),
};

test("calendar report keeps MAD minor amounts exact and all six blocks reconcile", () => {
  const report = buildMoneyAnalyticsReport(data, calendar);
  assert.ok(report.available);
  assert.equal(report.currency, "MAD");
  assert.equal(report.cashflow.inflowsMinor, 1008);
  assert.equal(report.cashflow.outflowsMinor, 1242);
  assert.equal(report.cashflow.expenseMinor, 909);
  assert.equal(report.cashflow.netCashflowMinor, -234);
  assert.equal(report.cashflow.incomeMinor, 1001);
  assert.equal(report.cashflow.reconciliationNetMinor, 7);
  assert.equal(report.cashflow.savingsTransferMinor, 333);
  assert.equal(report.cashflow.savingsRatePercent, 333 / 1008 * 100);
  assert.equal(report.cashflow.savingsProgressPercent, 50);
  assert.equal(report.cashflow.emergencyTargetMinor, 1234);
  assert.equal(report.cashflow.comparison?.expenseDeltaMinor, 798);
  assert.equal(report.spendingSplit.needVsWant.need.amountMinor, 405);
  assert.equal(report.spendingSplit.needVsWant.want.percent, 504 / 909 * 100);
  assert.equal(report.spendingSplit.purpose.fixed.amountMinor, 405);
  assert.equal(report.spendingSplit.purpose.flexible.amountMinor, 504);
  assert.equal(report.spendingSplit.purpose.emergency.amountMinor, 0);
  assert.deepEqual(report.dailyDiscipline, {
    dailyAverageMinor: 17, dailyReferenceMinor: 301, dayCloseCount: 3, comparableCloseCount: 2,
    closedUnderBudgetPercent: 50, weekdayAverageMinor: 24, weekendAverageMinor: 0,
  });
  assert.deepEqual(report.categoryDrift[0], {
    category: "coffee", actualMinor: 504, capMinor: 500, capActualMinor: 504, capDeltaMinor: 4, overCap: true, deltaMinor: 393,
  });
  assert.deepEqual(report.categoryDrift.map(({ category }) => category), ["coffee", "groceries", "transport"]);
  assert.equal(report.habits.coffee.visitCount, 2);
  assert.equal(report.habits.coffee.spendMinor, 504);
  assert.deepEqual(report.habits.coffee.weeklySeries.find((week) => week.weekStart === "2026-06-08"), {
    weekStart: "2026-06-08", visitCount: 2, spendMinor: 504, overVisitLimit: true, overSpendLimit: true,
  });
  assert.equal(report.habits.coffee.weeklySpendLimitMinor, 499);
  assert.equal(report.habits.coffee.weeklyAverageVisits, 2 / report.habits.coffee.weeklySeries.length);
  assert.deepEqual(report.habits.topMerchants, [
    { label: "Cafe", count: 1, amountMinor: 303 }, { label: "Espresso", count: 1, amountMinor: 201 },
  ]);
  assert.deepEqual(report.habits.paymentMix.map((row) => row.amountMinor), [303, 405, 0, 0, 0, 201]);
  assert.deepEqual(report.fixedObligations, {
    totalMinor: 760, obligationsLoadPercent: 760 / 1008 * 100, paid: { count: 1, amountMinor: 410 },
    pending: { count: 1, amountMinor: 200 }, overdue: { count: 1, amountMinor: 150 },
  });
  assert.equal(report.dailySeries.length, 30);
  assert.equal(report.dailySeries[0]?.spendMinor, 0);
  assert.equal(report.dailySeries.at(-1)?.date, "2026-06-15");
  assert.equal(report.weeklySeries.length, 0);
});

test("3p and 6p select initialized chronological periods and compare the latest two, with caps in the plan's period", () => {
  for (const [range, first, count] of [["3p", "p4", 3], ["6p", "p1", 6]] as const) {
    const window = resolveMoneyWindow({ range, now, timezone: "UTC" });
    const report = buildMoneyAnalyticsReport({ ...data, periods: [...periods].reverse() }, window);
    assert.ok(report.available);
    assert.equal(report.periodSeries.length, count);
    assert.equal(report.periodSeries[0]?.periodId, first);
    assert.deepEqual(report.periodSeries.at(-1), {
      periodId: "p6", label: "2026-06-01", startDate: "2026-06-01", endDate: "2026-06-27",
      inflowsMinor: 1008, expensesMinor: 909, savingsMinor: 333, netMinor: -234,
    });
    assert.equal(report.cashflow.expenseMinor, 1020);
    assert.equal(report.cashflow.comparison?.currentPeriodId, "p6");
    assert.equal(report.cashflow.comparison?.previousPeriodId, "p5");
    assert.equal(report.cashflow.comparison?.expenseDeltaMinor, 798);
    assert.equal(report.categoryDrift[0]?.actualMinor, 615);
    assert.equal(report.categoryDrift[0]?.capActualMinor, 504);
    assert.equal(report.fixedObligations.totalMinor, 760);
    assert.deepEqual(report.dailySeries, []);
  }
});

test("90d and YTD resolve local midnight, equal preceding windows and Monday-aligned weekly series", () => {
  const instant = new Date("2026-06-14T23:30:00Z");
  for (const [range, start, previous, days] of [
    ["90d", "2026-03-18", "2025-12-18", 90], ["ytd", "2026-01-01", "2025-07-19", 166],
  ] as const) {
    const window = resolveMoneyWindow({ mode: "calendar", range, timezone: "Africa/Casablanca", now: instant });
    assert.equal(window.localToday, "2026-06-15");
    assert.equal(window.mode, "calendar");
    assert.equal(window.startDate, start);
    assert.equal(window.previousStartDate, previous);
    const report = buildMoneyAnalyticsReport(data, window);
    assert.ok(report.available);
    assert.equal(report.dailySeries.length, days);
    assert.deepEqual(report.weeklySeries.find((week) => week.weekStart === "2026-06-08"), {
      weekStart: "2026-06-08", spendMinor: 504, inflowMinor: 0,
    });
    assert.equal(report.weeklySeries.at(-1)?.weekStart, "2026-06-15");
  }
});

test("drilldown matches window, kinds, and merchant fallback, limits candidates and projects compact rows", () => {
  const candidates = [...movements].reverse();
  const checks: [MoneyDrilldownQuery, string[]][] = [
    [{ kind: "period", periodId: "p6" }, ["reconcile", "saving", "food", "coffee-two", "coffee", "income"]],
    [{ kind: "day", localDate: "2026-06-10" }, ["coffee-two"]],
    [{ kind: "week", weekStart: "2026-06-08" }, ["food", "coffee-two", "coffee"]],
    [{ kind: "category", category: "coffee" }, ["coffee-two", "coffee"]],
    [{ kind: "merchant", label: "Espresso" }, ["coffee-two"]],
  ];
  for (const [drilldown, expected] of checks) {
    const window = drilldown.kind === "period" ? resolveMoneyWindow({ now }) : calendar;
    const result = filterMoneyDrilldownRows(candidates, periods, { window, drilldown });
    assert.deepEqual(result.rows.map((row) => row.id), expected);
    assert.ok(result.rows.every((row) => !("periodId" in row) && !("deletedAtIso" in row) && !("currency" in row)));
  }
  const result = filterMoneyDrilldownRows(candidates, periods, { window: calendar, drilldown: checks[3][0], limit: 0 });
  assert.equal(result.hasMore, true);
  assert.equal(result.rows.length, 1);
});

test("truncated and uninitialized reports degrade explicitly while a complete empty calendar is usable", () => {
  const window = resolveMoneyWindow({ now });
  assert.deepEqual(buildMoneyAnalyticsReport({ ...data, truncated: true }, window), {
    available: false, reason: "truncated", currency: "MAD", window,
  });
  const blank = { ...data, periods: [], movements: [], budgetPlans: [], coffeeVisitLines: [], coffeeVisits: [], dayCloses: [], obligations: [] };
  assert.equal(buildMoneyAnalyticsReport(blank, window).available, false);
  const report = buildMoneyAnalyticsReport(blank, calendar);
  assert.ok(report.available);
  assert.equal(report.cashflow.inflowsMinor, 0);
  assert.equal(report.cashflow.savingsRatePercent, null);
  assert.equal(report.dailyDiscipline.closedUnderBudgetPercent, null);
});

test("loader uses owner timezone, fallback and safe repository errors", async () => {
  const actor = createAuthenticatedActor("actor");
  const seen: string[] = [];
  const result = await loadMoneyAnalyticsReport({
    async listMoneyAnalyticsData(owner, window) {
      assert.equal(owner, actor);
      seen.push(window.timezone);
      return { ok: true, value: data };
    },
    async listMoneyDrilldownSlice() { throw new Error("unexpected drilldown"); },
  }, {
    async getTimezone(owner) { assert.equal(owner, actor); return { ok: true, value: null }; },
    async setTimezone() { throw new Error("unexpected timezone write"); },
  }, actor, { now });
  assert.ok(result.ok && result.data.available);
  assert.deepEqual(seen, ["Africa/Casablanca"]);

  const failure = await loadMoneyAnalyticsReport({
    async listMoneyAnalyticsData() { return { ok: false, error: { code: "forbidden" } }; },
    async listMoneyDrilldownSlice() { throw new Error("unexpected drilldown"); },
  }, {
    async getTimezone() { return { ok: true, value: "UTC" }; },
    async setTimezone() { throw new Error("unexpected timezone write"); },
  }, actor, { now });
  assert.deepEqual(failure, { ok: false, code: "forbidden", errorMessage: "Unable to load money analytics right now." });
});

test("aggregates 5,000 movements with exact totals under a one-second processing budget", () => {
  const rows = Array.from({ length: 5000 }, (_, index) => movement(String(index), "2026-06-12", { merchant: `Cafe ${index % 20}` }));
  const start = performance.now();
  const report = buildMoneyAnalyticsReport({ ...data, movements: rows }, calendar);
  const elapsed = performance.now() - start;
  assert.ok(report.available);
  assert.equal(report.cashflow.expenseMinor, 505_000);
  assert.equal(report.habits.topMerchants.length, 8);
  assert.equal(report.habits.topMerchants[0]?.count, 250);
  assert.ok(elapsed < 1000, `Report took ${elapsed.toFixed(1)} ms`);
  assert.equal("movements" in report, false);
});

test("custom range forces calendar mode with equal-length previous window", () => {
  const window = resolveMoneyWindow({ from: "2026-05-01", to: "2026-05-31", now, timezone: "UTC" });
  assert.equal(window.mode, "calendar");
  assert.equal(window.range, "custom");
  assert.equal(window.startDate, "2026-05-01");
  assert.equal(window.endDateExclusive, "2026-06-01");
  assert.equal(window.previousStartDate, "2026-03-31");
  assert.equal(window.localToday, "2026-06-15");
});

test("loader rejects incomplete, reversed, unreal and >366-day custom ranges as validation", async () => {
  const actor = createAuthenticatedActor("actor");
  const repository = {
    async listMoneyAnalyticsData() { throw new Error("must not query on invalid range"); },
    async listMoneyDrilldownSlice() { throw new Error("must not query on invalid range"); },
  };
  const timeContext = {
    async getTimezone() { return { ok: true as const, value: "UTC" }; },
    async setTimezone() { throw new Error("unexpected timezone write"); },
  };
  for (const input of [
    { from: "2026-05-01" },
    { to: "2026-05-31" },
    { from: "2026-05-31", to: "2026-05-01" },
    { from: "2026-02-30", to: "2026-03-01" },
    { from: "2025-01-01", to: "2026-02-04" },
    { range: "custom" as const },
  ]) {
    const result = await loadMoneyAnalyticsReport(repository, timeContext, actor, { ...input, now });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "validation");
  }
});

test("loader passes the resolved custom calendar window to the repository", async () => {
  const actor = createAuthenticatedActor("actor");
  const seen: string[] = [];
  const result = await loadMoneyAnalyticsReport({
    async listMoneyAnalyticsData(_owner: typeof actor, window: (typeof calendar)) {
      seen.push(`${window.mode}:${"range" in window ? window.range : "?"}:${"startDate" in window ? window.startDate : "-"}`);
      return { ok: true as const, value: data };
    },
    async listMoneyDrilldownSlice() { throw new Error("unexpected drilldown"); },
  }, {
    async getTimezone() { return { ok: true as const, value: "UTC" }; },
    async setTimezone() { throw new Error("unexpected timezone write"); },
  }, actor, { from: "2026-05-01", to: "2026-05-31", now });
  assert.equal(result.ok, true);
  assert.deepEqual(seen, ["calendar:custom:2026-05-01"]);
});
