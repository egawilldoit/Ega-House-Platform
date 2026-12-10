import { EXPENSE_PAYMENT_METHOD_VALUES, type ExpenseCategory } from "@ega/domain/expenses";
import { MONEY_CURRENCY, MONEY_DEFAULT_TIMEZONE } from "@ega/domain/money";
import { addDaysToIsoDate, getLocalDateInTimezone, isValidIANATimeZone } from "@ega/domain/time-context";

import type { AuthenticatedActor } from "../auth/actor";
import { movementEffect } from "../money/summary";
import { applicationFailure, applicationSuccess, type ApplicationResult } from "../shared/result";
import { resolveEffectiveTimezone, type TimeContextRepository } from "../shared/time-context";
import { validateCustomDateRange, MONEY_DRILLDOWN_MAX_LIMIT } from "./ports";
import type {
  MoneyAnalyticsData,
  MoneyAnalyticsMovementRow,
  MoneyAnalyticsPeriodRow,
  MoneyAnalyticsRepository,
  MoneyAnalyticsWindow,
  MoneyDrilldownRow,
  MoneyDrilldownSlice,
  MoneyDrilldownSliceQuery,
  MoneyMode,
  MoneyRange,
} from "./ports";

export type MoneyReportInput = Readonly<{
  mode?: MoneyMode;
  range?: MoneyRange;
  timezone?: string;
  now?: Date;
  /** Inclusive owner-local custom bounds; both or neither, max 366 days. Forces calendar mode. */
  from?: string;
  to?: string;
}>;

export type MoneyDrilldownInput = Readonly<{
  mode?: MoneyMode;
  range?: MoneyRange;
  timezone?: string;
  now?: Date;
  from?: string;
  to?: string;
  drilldown: import("./ports").MoneyDrilldownQuery;
  detailLimit?: number;
}>;

export function resolveMoneyWindow(input: MoneyReportInput = {}): MoneyAnalyticsWindow {
  const { now = new Date(), mode = "periods", range } = input;
  const requestedTimezone = input.timezone ?? MONEY_DEFAULT_TIMEZONE;
  const timezone = isValidIANATimeZone(requestedTimezone) ? requestedTimezone : "UTC";
  const localToday = getLocalDateInTimezone(now, timezone);
  const customValidation = validateCustomDateRange(input.from, input.to);
  if (customValidation.ok && customValidation.range) {
    const startDate = customValidation.range.from;
    const endDateExclusive = addDaysToIsoDate(customValidation.range.to, 1);
    const days = (Date.parse(endDateExclusive) - Date.parse(startDate)) / 86_400_000;
    return {
      timezone, localToday, endDateExclusive,
      mode: "calendar", range: "custom", startDate,
      previousStartDate: addDaysToIsoDate(startDate, -days),
    };
  }
  const endDateExclusive = addDaysToIsoDate(localToday, 1);
  const base = { timezone, localToday, endDateExclusive };
  if (mode === "periods") return { ...base, mode, range: range === "3p" ? "3p" : "6p" };

  const calendarRange = range === "90d" || range === "ytd" ? range : "30d";
  const startDate = calendarRange === "ytd"
    ? `${localToday.slice(0, 4)}-01-01`
    : addDaysToIsoDate(endDateExclusive, calendarRange === "90d" ? -90 : -30);
  const days = (Date.parse(endDateExclusive) - Date.parse(startDate)) / 86_400_000;
  return { ...base, mode, range: calendarRange, startDate, previousStartDate: addDaysToIsoDate(startDate, -days) };
}

function initializedPeriods(periods: readonly MoneyAnalyticsPeriodRow[], today: string) {
  return periods
    .filter((period) => period.initialization !== "uninitialized" && period.startDate <= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
}

function selectedPeriods(periods: readonly MoneyAnalyticsPeriodRow[], window: MoneyAnalyticsWindow) {
  if (window.mode === "calendar") return [];
  return initializedPeriods(periods, window.localToday).slice(window.range === "3p" ? -3 : -6);
}

function periodContains(period: MoneyAnalyticsPeriodRow, date: string) {
  return date >= period.startDate && date <= period.endDate;
}

function weekday(date: string) {
  return new Date(date).getUTCDay();
}

function monday(date: string) {
  return addDaysToIsoDate(date, -((weekday(date) + 6) % 7));
}

function merchantLabel(row: MoneyAnalyticsMovementRow) {
  return row.merchant?.trim() || row.itemLabel?.trim() || null;
}

function eligibleMovement(row: MoneyAnalyticsMovementRow) {
  return row.deletedAtIso === null && row.currency === MONEY_CURRENCY && row.kind !== "opening";
}

function cashflow() {
  return {
    inflowsMinor: 0, outflowsMinor: 0, expenseMinor: 0, savingsTransferMinor: 0,
    netCashflowMinor: 0, incomeMinor: 0, reconciliationNetMinor: 0,
  };
}

type Cashflow = ReturnType<typeof cashflow>;

function recordCashflow(total: Cashflow, effect: ReturnType<typeof movementEffect>) {
  total.inflowsMinor += Math.max(0, effect.cashDeltaMinor);
  total.outflowsMinor += Math.max(0, -effect.cashDeltaMinor);
  total.netCashflowMinor += effect.cashDeltaMinor;
  total.expenseMinor += effect.expenseTotalDeltaMinor;
  total.savingsTransferMinor += effect.savingsFundedDeltaMinor;
  if (effect.kind === "income") total.incomeMinor += effect.cashDeltaMinor;
  if (effect.kind === "reconciliation_adjustment") total.reconciliationNetMinor += effect.cashDeltaMinor;
}

function increment<K>(totals: Map<K, number>, key: K, amount: number) {
  totals.set(key, (totals.get(key) ?? 0) + amount);
}

function percent(part: number, total: number) {
  return total > 0 ? part / total * 100 : null;
}

function averageMinor(total: number, count: number) {
  return count > 0 ? Math.round(total / count) : null;
}

function daySeriesRow(date: string) {
  return { date, dayOfWeek: weekday(date), spendMinor: 0, inflowMinor: 0 };
}

function weeklyBucket(weeks: Map<string, { weekStart: string; spendMinor: number; inflowMinor: number }>, date: string) {
  const weekStart = monday(date);
  const existing = weeks.get(weekStart);
  if (existing) return existing;
  const week = { weekStart, spendMinor: 0, inflowMinor: 0 };
  weeks.set(weekStart, week);
  return week;
}

function addReportDays(days: Map<string, ReturnType<typeof daySeriesRow>>, start: string, end: string) {
  for (let date = start; date < end; date = addDaysToIsoDate(date, 1)) {
    if (!days.has(date)) days.set(date, daySeriesRow(date));
  }
}

function objectFields(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function nonnegativeMinor(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function closeEvidence(snapshot: unknown) {
  const fields = objectFields(snapshot);
  const reference = objectFields(fields?.dailyReference);
  if (fields?.currency !== MONEY_CURRENCY || reference?.available !== true ||
      !nonnegativeMinor(reference.referenceMinor) || !nonnegativeMinor(fields.dailyIncludedSpendMinor)) {
    return null;
  }
  return { referenceMinor: reference.referenceMinor, spendMinor: fields.dailyIncludedSpendMinor };
}

const PAYMENT_METHODS = [...EXPENSE_PAYMENT_METHOD_VALUES, "unspecified"] as const;

function buildAvailableReport(data: MoneyAnalyticsData, window: MoneyAnalyticsWindow, periods: readonly MoneyAnalyticsPeriodRow[]) {
  const periodById = new Map(periods.map((period) => [period.id, period]));
  const latest = periods.at(-1);
  const preceding = periods.at(-2);
  const calendarPeriods = window.mode === "calendar" ? initializedPeriods(data.periods, window.localToday).reverse() : [];
  const planPeriod = latest ?? calendarPeriods.find((period) => period.lifecycle === "tracking" && periodContains(period, window.localToday))
    ?? calendarPeriods.find((period) => window.mode === "calendar" && period.endDate >= window.startDate);
  const plan = data.budgetPlans.find((row) => row.periodId === planPeriod?.id);
  const totals = cashflow();
  const previous = cashflow();
  const periodTotals = new Map(periods.map((period) => [period.id, cashflow()]));
  const categoryTotals = new Map<ExpenseCategory, number>();
  const latestCategories = new Map<ExpenseCategory, number>();
  const capCategoryTotals = new Map<ExpenseCategory, number>();
  let planSavingsMinor = 0;
  let planEmergencyUsedMinor = 0;
  const previousCategories = new Map<ExpenseCategory, number>();
  const merchants = new Map<string, { label: string; count: number; amountMinor: number }>();
  const needVsWant = { need: 0, want: 0 };
  const purpose = { fixed: 0, flexible: 0, emergency: 0 };
  const payments = new Map<(typeof PAYMENT_METHODS)[number], number>();
  const days = new Map<string, ReturnType<typeof daySeriesRow>>();
  if (window.mode === "calendar") {
    addReportDays(days, window.startDate, window.endDateExclusive);
  } else {
    for (const period of periods) {
      const end = period.endDate < window.localToday ? addDaysToIsoDate(period.endDate, 1) : window.endDateExclusive;
      addReportDays(days, period.startDate, end);
    }
  }

  const coffeeWeeks = new Map<string, { weekStart: string; visitCount: number; spendMinor: number }>();
  for (const date of days.keys()) {
    const weekStart = monday(date);
    if (!coffeeWeeks.has(weekStart)) coffeeWeeks.set(weekStart, { weekStart, visitCount: 0, spendMinor: 0 });
  }
  type CoffeeWeek = NonNullable<ReturnType<typeof coffeeWeeks.get>>;
  const coffeeWeekByVisit = new Map<string, { week: CoffeeWeek; date: string }>();
  for (const visit of data.coffeeVisits) {
    if (!days.has(visit.localDate)) continue;
    const week = coffeeWeeks.get(monday(visit.localDate));
    if (!week) continue;
    week.visitCount++;
    coffeeWeekByVisit.set(visit.id, { week, date: visit.localDate });
  }
  const coffeeWeekByExpense = new Map<string, { week: CoffeeWeek; date: string }>();
  for (const line of data.coffeeVisitLines) {
    const visit = coffeeWeekByVisit.get(line.visitId);
    if (visit) coffeeWeekByExpense.set(line.expenseId, visit);
  }

  for (const row of data.movements) {
    if (!eligibleMovement(row)) continue;
    const date = row.bookingDate;
    const effect = movementEffect(row);
    if (window.mode === "calendar" && date >= window.previousStartDate && date < window.startDate) {
      recordCashflow(previous, effect);
      if (row.kind === "expense" && row.category) increment(previousCategories, row.category, row.amountMinor);
      continue;
    }
    const day = days.get(date);
    if (!day) continue;
    if (window.mode === "periods") {
      const period = row.periodId ? periodById.get(row.periodId) : undefined;
      const periodTotal = period ? periodTotals.get(period.id) : undefined;
      if (!period || !periodTotal || !periodContains(period, date)) continue;
      recordCashflow(periodTotal, effect);
      if (period.id === preceding?.id && row.kind === "expense" && row.category) {
        increment(previousCategories, row.category, row.amountMinor);
      }
      if (period.id === latest?.id && row.kind === "expense" && row.category) {
        increment(latestCategories, row.category, row.amountMinor);
      }
    }
    recordCashflow(totals, effect);
    if (planPeriod && row.periodId === planPeriod.id && periodContains(planPeriod, date)) {
      planSavingsMinor += effect.savingsFundedDeltaMinor;
      if (row.kind === "expense" && row.category) increment(capCategoryTotals, row.category, row.amountMinor);
      if (row.kind === "expense" && row.purpose === "emergency") planEmergencyUsedMinor += row.amountMinor;
    }
    day.spendMinor += effect.dailyIncludedDeltaMinor;
    day.inflowMinor += Math.max(0, effect.cashDeltaMinor);
    if (row.kind !== "expense") continue;
    if (row.category) increment(categoryTotals, row.category, row.amountMinor);
    if (row.needVsWant) needVsWant[row.needVsWant] += row.amountMinor;
    if (row.purpose) purpose[row.purpose] += row.amountMinor;
    increment(payments, row.paymentMethod ?? "unspecified", row.amountMinor);
    const label = merchantLabel(row);
    if (label) {
      const merchant = merchants.get(label) ?? { label, count: 0, amountMinor: 0 };
      merchant.count++;
      merchant.amountMinor += row.amountMinor;
      merchants.set(label, merchant);
    }
    const coffeeVisit = coffeeWeekByExpense.get(row.id);
    if (coffeeVisit?.date === date && row.category === "coffee") coffeeVisit.week.spendMinor += row.amountMinor;
  }

  const periodSeries = periods.map((period) => {
    const total = periodTotals.get(period.id) ?? cashflow();
    return {
      periodId: period.id,
      label: period.startDate,
      startDate: period.startDate,
      endDate: period.endDate,
      inflowsMinor: total.inflowsMinor,
      expensesMinor: total.expenseMinor,
      savingsMinor: total.savingsTransferMinor,
      netMinor: total.netCashflowMinor,
    };
  });
  const weeks = new Map<string, { weekStart: string; spendMinor: number; inflowMinor: number }>();
  let weekdayCount = 0;
  let weekdaySpend = 0;
  let weekendCount = 0;
  let weekendSpend = 0;
  for (const day of days.values()) {
    if (day.dayOfWeek === 0 || day.dayOfWeek === 6) {
      weekendCount++;
      weekendSpend += day.spendMinor;
    } else {
      weekdayCount++;
      weekdaySpend += day.spendMinor;
    }
    if (window.mode === "calendar" && window.range !== "30d") {
      const week = weeklyBucket(weeks, day.date);
      week.spendMinor += day.spendMinor;
      week.inflowMinor += day.inflowMinor;
    }
  }

  let closeCount = 0;
  let comparableCloseCount = 0;
  let underReferenceCount = 0;
  let referenceTotal = 0;
  for (const close of data.dayCloses) {
    if (!days.has(close.closeDate)) continue;
    if (window.mode === "periods") {
      const period = periodById.get(close.periodId);
      if (!period || !periodContains(period, close.closeDate)) continue;
    }
    closeCount++;
    const evidence = closeEvidence(close.snapshot);
    if (!evidence) continue;
    comparableCloseCount++;
    referenceTotal += evidence.referenceMinor;
    if (evidence.spendMinor <= evidence.referenceMinor) underReferenceCount++;
  }

  const currentComparison = latest ? periodTotals.get(latest.id) : totals;
  const previousComparison = window.mode === "calendar" ? previous : preceding && periodTotals.get(preceding.id);
  const currentCategories = window.mode === "calendar" ? categoryTotals : latestCategories;
  const allocations = plan?.allocations ?? {};
  const categories = new Set([
    ...categoryTotals.keys(),
    ...previousCategories.keys(),
    ...Object.keys(allocations) as ExpenseCategory[],
  ]);
  const categoryDrift = [...categories].map((category) => {
    const actualMinor = categoryTotals.get(category) ?? 0;
    // A single plan applies to its own period. In calendar mode caps apply
    // only to the portion of that period visible inside the calendar window.
    const capMinor = allocations[category] ?? null;
    const capActualMinor = capCategoryTotals.get(category) ?? 0;
    const capDeltaMinor = capMinor === null ? null : capActualMinor - capMinor;
    return {
      category, actualMinor, capMinor, capActualMinor, capDeltaMinor,
      overCap: capDeltaMinor !== null && capDeltaMinor > 0,
      deltaMinor: previousComparison ? (currentCategories.get(category) ?? 0) - (previousCategories.get(category) ?? 0) : null,
    };
  }).sort((a, b) => b.actualMinor - a.actualMinor || a.category.localeCompare(b.category));

  const obligations = {
    paid: { count: 0, amountMinor: 0 },
    pending: { count: 0, amountMinor: 0 },
    overdue: { count: 0, amountMinor: 0 },
  };
  for (const row of data.obligations) {
    if (row.state !== "paid" && row.state !== "pending") continue;
    if (row.periodStart >= window.endDateExclusive) continue;
    const overlaps = window.mode === "calendar"
      ? row.periodEnd >= window.startDate
      : periods.some((period) => row.periodEnd >= period.startDate && row.periodStart <= period.endDate);
    if (!overlaps) continue;
    const status = row.state === "pending" && row.dueDate && row.dueDate < window.localToday ? "overdue" : row.state;
    obligations[status].count++;
    obligations[status].amountMinor += row.amountMinor;
  }
  const obligationsMinor = obligations.paid.amountMinor + obligations.pending.amountMinor + obligations.overdue.amountMinor;

  const weeklyVisitLimit = plan?.coffeeWeeklyVisitLimit ?? null;
  const weeklySpendLimitMinor = plan?.coffeeWeeklySpendLimitMinor ?? null;
  let visitCount = 0;
  let coffeeSpendMinor = 0;
  const weeklyCoffee = [...coffeeWeeks.values()].map((week) => {
    visitCount += week.visitCount;
    coffeeSpendMinor += week.spendMinor;
    return {
      ...week,
      overVisitLimit: weeklyVisitLimit !== null && week.visitCount > weeklyVisitLimit,
      overSpendLimit: weeklySpendLimitMinor !== null && week.spendMinor > weeklySpendLimitMinor,
    };
  });
  const savingsTargetMinor = plan?.savingsTargetMinor ?? null;
  const savingsTargetFundedMinor = planPeriod ? planSavingsMinor : null;
  const emergencyTargetMinor = plan?.emergencyTargetMinor ?? null;
  const share = (amountMinor: number) => ({ amountMinor, percent: percent(amountMinor, totals.expenseMinor) });
  return {
    available: true as const,
    currency: MONEY_CURRENCY,
    window,
    cashflow: {
      ...totals,
      savingsRatePercent: percent(totals.savingsTransferMinor, totals.inflowsMinor),
      savingsTargetMinor,
      savingsTargetFundedMinor,
      savingsProgressPercent: savingsTargetMinor === null || savingsTargetFundedMinor === null
        ? null : percent(savingsTargetFundedMinor, savingsTargetMinor),
      emergencyTargetMinor,
      emergencyUsedMinor: planPeriod ? planEmergencyUsedMinor : null,
      emergencyUsedPercent: emergencyTargetMinor === null ? null : percent(planEmergencyUsedMinor, emergencyTargetMinor),
      comparison: currentComparison && previousComparison ? {
        currentPeriodId: latest?.id ?? null,
        previousPeriodId: preceding?.id ?? null,
        inflowsDeltaMinor: currentComparison.inflowsMinor - previousComparison.inflowsMinor,
        outflowsDeltaMinor: currentComparison.outflowsMinor - previousComparison.outflowsMinor,
        expenseDeltaMinor: currentComparison.expenseMinor - previousComparison.expenseMinor,
        netCashflowDeltaMinor: currentComparison.netCashflowMinor - previousComparison.netCashflowMinor,
        savingsTransferDeltaMinor: currentComparison.savingsTransferMinor - previousComparison.savingsTransferMinor,
      } : null,
    },
    spendingSplit: {
      needVsWant: { need: share(needVsWant.need), want: share(needVsWant.want) },
      purpose: { fixed: share(purpose.fixed), flexible: share(purpose.flexible), emergency: share(purpose.emergency) },
    },
    dailyDiscipline: {
      dailyAverageMinor: averageMinor(weekdaySpend + weekendSpend, days.size),
      dailyReferenceMinor: averageMinor(referenceTotal, comparableCloseCount),
      dayCloseCount: closeCount,
      comparableCloseCount,
      closedUnderBudgetPercent: percent(underReferenceCount, comparableCloseCount),
      weekdayAverageMinor: averageMinor(weekdaySpend, weekdayCount),
      weekendAverageMinor: averageMinor(weekendSpend, weekendCount),
    },
    categoryDrift,
    habits: {
      coffee: {
        visitCount,
        spendMinor: coffeeSpendMinor,
        weeklyAverageVisits: weeklyCoffee.length ? visitCount / weeklyCoffee.length : null,
        weeklyAverageSpendMinor: averageMinor(coffeeSpendMinor, weeklyCoffee.length),
        weeklyVisitLimit,
        weeklySpendLimitMinor,
        weeklySeries: weeklyCoffee,
      },
      topMerchants: [...merchants.values()].sort((a, b) => b.amountMinor - a.amountMinor || a.label.localeCompare(b.label)).slice(0, 8),
      paymentMix: PAYMENT_METHODS.map((method) => ({ method, ...share(payments.get(method) ?? 0) })),
    },
    fixedObligations: {
      totalMinor: obligationsMinor,
      obligationsLoadPercent: percent(obligationsMinor, totals.inflowsMinor),
      ...obligations,
    },
    periodSeries,
    dailySeries: window.mode === "calendar" ? [...days.values()] : [],
    weeklySeries: [...weeks.values()],
  };
}

export type MoneyAnalyticsReport = ReturnType<typeof buildAvailableReport> | Readonly<{
  available: false;
  reason: "truncated" | "uninitialized";
  currency: typeof MONEY_CURRENCY;
  window: MoneyAnalyticsWindow;
}>;

export function buildMoneyAnalyticsReport(data: MoneyAnalyticsData, window: MoneyAnalyticsWindow): MoneyAnalyticsReport {
  if (data.truncated) return { available: false, reason: "truncated", currency: MONEY_CURRENCY, window };
  const periods = selectedPeriods(data.periods, window);
  if (window.mode === "periods" && !periods.length) {
    return { available: false, reason: "uninitialized", currency: MONEY_CURRENCY, window };
  }
  return buildAvailableReport(data, window, periods);
}

export function moneyDrilldownLimit(limit = 50) {
  return Number.isFinite(limit) ? Math.max(1, Math.min(MONEY_DRILLDOWN_MAX_LIMIT, Math.floor(limit))) : 50;
}

/** Candidates arrive newest first from the repository. */
export function filterMoneyDrilldownRows(
  candidates: readonly MoneyAnalyticsMovementRow[],
  periods: readonly MoneyAnalyticsPeriodRow[],
  query: MoneyDrilldownSliceQuery,
): MoneyDrilldownSlice {
  const { window, drilldown } = query;
  const limit = moneyDrilldownLimit(query.limit);
  const chosen = new Map(selectedPeriods(periods, window).map((period) => [period.id, period]));
  const weekEnd = drilldown.kind === "week" ? addDaysToIsoDate(drilldown.weekStart, 7) : null;
  const rows: MoneyDrilldownRow[] = [];
  for (const row of candidates) {
    if (!eligibleMovement(row) || row.bookingDate >= window.endDateExclusive) continue;
    if (window.mode === "calendar") {
      if (row.bookingDate < window.startDate) continue;
    } else {
      const period = row.periodId ? chosen.get(row.periodId) : undefined;
      if (!period || !periodContains(period, row.bookingDate)) continue;
    }
    switch (drilldown.kind) {
      case "period": if (row.periodId !== drilldown.periodId) continue; break;
      case "day": if (row.bookingDate !== drilldown.localDate) continue; break;
      case "week": if (!weekEnd || row.bookingDate < drilldown.weekStart || row.bookingDate >= weekEnd) continue; break;
      case "category": if (row.kind !== "expense" || row.category !== drilldown.category) continue; break;
      case "merchant": if (row.kind !== "expense" || merchantLabel(row) !== drilldown.label) continue; break;
    }
    if (rows.length === limit) return { rows, hasMore: true };
    const { id, bookingDate, kind, direction, amountMinor, category, itemLabel, merchant, needVsWant, paymentMethod, purpose, countsInDaily } = row;
    rows.push({ id, bookingDate, kind, direction, amountMinor, category, itemLabel, merchant, needVsWant, paymentMethod, purpose, countsInDaily });
  }
  return { rows, hasMore: false };
}

export async function loadMoneyAnalyticsReport(
  repository: MoneyAnalyticsRepository,
  timeContext: TimeContextRepository,
  actor: AuthenticatedActor,
  input: MoneyReportInput = {},
): Promise<ApplicationResult<MoneyAnalyticsReport>> {
  const customValidation = validateCustomDateRange(input.from, input.to);
  if (!customValidation.ok) return applicationFailure(customValidation.message, "validation");
  if (input.range === "custom" && !customValidation.range) {
    return applicationFailure("from and to must be supplied together for a custom date range.", "validation");
  }
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) return applicationFailure("Current time is invalid.");
  const time = await resolveEffectiveTimezone(actor, timeContext, input.timezone);
  if (!time.ok) return applicationFailure(time.errorMessage, time.code);
  const timezone = time.data.fallback === "missing_timezone" ? MONEY_DEFAULT_TIMEZONE : time.data.timezone;
  const window = resolveMoneyWindow({ ...input, now, timezone });
  const result = await repository.listMoneyAnalyticsData(actor, window);
  if (!result.ok) return applicationFailure("Unable to load money analytics right now.", result.error.code);
  return applicationSuccess(buildMoneyAnalyticsReport(result.value, window));
}

/** On-demand bounded drilldown slice over the same canonical window rules. */
export async function loadMoneyDrilldownSlice(
  repository: MoneyAnalyticsRepository,
  timeContext: TimeContextRepository,
  actor: AuthenticatedActor,
  input: MoneyDrilldownInput,
): Promise<ApplicationResult<MoneyDrilldownSlice>> {
  const customValidation = validateCustomDateRange(input.from, input.to);
  if (!customValidation.ok) return applicationFailure(customValidation.message, "validation");
  if (input.range === "custom" && !customValidation.range) {
    return applicationFailure("from and to must be supplied together for a custom date range.", "validation");
  }
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) return applicationFailure("Current time is invalid.");
  const time = await resolveEffectiveTimezone(actor, timeContext, input.timezone);
  if (!time.ok) return applicationFailure(time.errorMessage, time.code);
  const timezone = time.data.fallback === "missing_timezone" ? MONEY_DEFAULT_TIMEZONE : time.data.timezone;
  const window = resolveMoneyWindow({ ...input, now, timezone });
  const result = await repository.listMoneyDrilldownSlice(actor, {
    window,
    drilldown: input.drilldown,
    limit: moneyDrilldownLimit(input.detailLimit ?? 25),
  });
  if (!result.ok) return applicationFailure("Unable to load money analytics right now.", result.error.code);
  return applicationSuccess(result.value);
}
