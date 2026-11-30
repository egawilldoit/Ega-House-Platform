import assert from "node:assert/strict";
import test from "node:test";

import type { MoneyLedgerRow } from "../src/money";
import { projectMoneyWorkbook } from "../src/money-workbook";

function expense(date: string, fields: Partial<MoneyLedgerRow> = {}): MoneyLedgerRow {
  return {
    id: date,
    kind: "expense",
    direction: "out",
    amountMinor: 700,
    currency: "MAD",
    category: "coffee",
    merchant: null,
    note: null,
    needVsWant: "want",
    paymentMethod: null,
    purpose: "flexible",
    countsInDaily: true,
    bookingDate: date,
    occurredAt: null,
    periodId: null,
    idempotencyKey: date,
    version: 1,
    deletedAt: null,
    createdAt: `${date}T00:00:00Z`,
    updatedAt: `${date}T00:00:00Z`,
    ...fields,
  };
}

test("November counts civil dates with verified zero spend and keeps coffee spend distinct", () => {
  const result = projectMoneyWorkbook({
    startDate: "2026-11-01",
    endDate: "2026-11-22",
    cutoff: "2026-11-08",
    localToday: "2026-11-08",
    movements: [
      expense("2026-11-01"),
      expense("2026-11-03", { purpose: "fixed", countsInDaily: false }),
      expense("2026-11-06", { category: "groceries", needVsWant: "need", amountMinor: 1_400 }),
      expense("2026-11-08", { category: "groceries", needVsWant: null }),
      expense("2026-11-08", { category: "groceries", countsInDaily: false, amountMinor: 10_000 }),
      expense("2026-11-08", { kind: "reconciliation_adjustment", amountMinor: 2_000 }),
      expense("2026-11-09", { amountMinor: 40_000 }),
    ],
    closes: [],
    currentReference: { date: "2026-11-08", referenceMinor: 960 },
    savings: { fundedMinor: 3_000, targetMinor: 10_000 },
  });

  assert.equal(result.partialDay, true);
  assert.deepEqual(result.sevenDay, { days: 7, flexibleMinor: 300, coffeeMinor: 100 });
  assert.deepEqual(result.forecast, { early: false, coffeeMinor: 3_850, wantsMinor: 1_925 });
  assert.deepEqual(result.flexible, {
    totalMinor: 2_800, wantMinor: 700, needMinor: 1_400, unclassifiedMinor: 700, wantsWarning: false,
  });
  assert.deepEqual(result.dailySeries[1], { date: "2026-11-02", spendMinor: 0, limitMinor: null });
  assert.deepEqual(result.dailySeries.at(-1), { date: "2026-11-08", spendMinor: 700, limitMinor: 960 });
  assert.deepEqual(result.savings, { fundedMinor: 3_000, targetMinor: 10_000 });
});

test("August uses the configured period length and keeps incomplete inputs unavailable", () => {
  const input = {
    startDate: "2026-08-01",
    endDate: "2026-08-31",
    cutoff: "2026-08-02",
    localToday: "2026-09-01",
    closes: [],
    currentReference: null,
    savings: { fundedMinor: 5_000, targetMinor: 0 },
  };
  const result = projectMoneyWorkbook({
    ...input,
    movements: [
      expense("2026-08-01", { amountMinor: 234 }),
      expense("2026-08-02", { deletedAt: "2026-08-12T08:00:00Z" }),
    ],
  });
  assert.deepEqual(result.forecast, { early: true, coffeeMinor: 3_627, wantsMinor: 3_627 });
  assert.equal(result.partialDay, false);
  assert.equal(result.savings, null);
  assert.equal(result.flexible?.wantsWarning, true);
  const incomplete = projectMoneyWorkbook({ ...input, movements: null, savings: { fundedMinor: 0, targetMinor: 100 } });
  assert.equal(incomplete.forecast, null);
  assert.equal(incomplete.sevenDay, null);
  assert.equal(incomplete.flexible, null);
  assert.equal(incomplete.dailySeries[0]?.spendMinor, null);
  assert.deepEqual(incomplete.savings, { fundedMinor: 0, targetMinor: 100 });
});

test("November 21 daily target reflects posted bills and corrections without counting them as daily spend", () => {
  const input = {
    startDate: "2026-11-09",
    endDate: "2026-11-30",
    cutoff: "2026-11-21",
    localToday: "2026-11-21",
    closes: [],
    currentReference: { date: "2026-11-21", referenceMinor: 4_985 },
    savings: null,
    safeFlexibleMinor: 27_600,
    movements: [
      expense("2026-11-21", { category: "groceries", amountMinor: 4_100 }),
      expense("2026-11-21", { amountMinor: 18_700, countsInDaily: false }),
      expense("2026-11-21", { kind: "reconciliation_adjustment", amountMinor: 12_250 }),
      expense("2026-11-21", { kind: "reconciliation_adjustment", direction: "in", amountMinor: 100 }),
    ],
  };
  const result = projectMoneyWorkbook(input);
  assert.deepEqual(result.liveDaily, { targetMinor: 3_170, spentMinor: 4_100, remainingMinor: -930 });
  assert.equal(result.dailySeries.at(-1)?.limitMinor, 4_985);
  assert.equal(projectMoneyWorkbook({ ...input, movements: null }).liveDaily, null);
  assert.equal(projectMoneyWorkbook({ ...input, safeFlexibleMinor: undefined }).liveDaily, null);
});
