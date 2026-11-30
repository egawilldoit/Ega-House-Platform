import { addDaysToIsoDate } from "./time-context";
import { defaultCountsInDaily, type MoneyDayClose, type MoneyLedgerRow } from "./money";

export function projectMoneyWorkbook(input: {
  startDate: string;
  endDate: string;
  cutoff: string;
  localToday: string;
  movements: readonly MoneyLedgerRow[] | null;
  closes: readonly MoneyDayClose[];
  currentReference: { date: string; referenceMinor: number } | null;
  savings: { fundedMinor: number; targetMinor: number } | null;
  safeFlexibleMinor?: number;
}) {
  const days: Array<{
    date: string;
    dailySpendMinor: number;
    flexibleMinor: number;
    coffeeMinor: number;
    needMinor: number;
    wantMinor: number;
    unclassifiedMinor: number;
  }> = [];
  for (let date = input.startDate; date <= input.cutoff && date <= input.endDate && date <= input.localToday; date = addDaysToIsoDate(date, 1)) {
    days.push({ date, dailySpendMinor: 0, flexibleMinor: 0, coffeeMinor: 0, needMinor: 0, wantMinor: 0, unclassifiedMinor: 0 });
  }
  const byDate = new Map(days.map((day) => [day.date, day]));
  for (const row of input.movements ?? []) {
    const day = byDate.get(row.bookingDate);
    if (!day || row.kind !== "expense" || row.direction !== "out" || row.deletedAt) continue;
    if (row.category === "coffee") day.coffeeMinor += row.amountMinor;
    if (!row.countsInDaily) continue;
    day.dailySpendMinor += row.amountMinor;
    const flexible = row.purpose === "flexible" ||
      (row.purpose === null && defaultCountsInDaily("expense", null, row.category));
    if (!flexible) continue;
    day.flexibleMinor += row.amountMinor;
    if (row.needVsWant === "need") day.needMinor += row.amountMinor;
    else if (row.needVsWant === "want") day.wantMinor += row.amountMinor;
    else day.unclassifiedMinor += row.amountMinor;
  }

  const sum = (key: "flexibleMinor" | "coffeeMinor" | "needMinor" | "wantMinor" | "unclassifiedMinor", range = days) =>
    range.reduce((total, day) => total + day[key], 0);
  const hasSpend = input.movements !== null && days.length > 0;
  const recent = days.slice(-7);
  const periodLength = Math.round(
    (Date.parse(input.endDate) - Date.parse(input.startDate)) / 86_400_000,
  ) + 1;
  const flexibleMinor = sum("flexibleMinor");
  const wantMinor = sum("wantMinor");
  const limits = new Map(input.closes.flatMap(({ closeDate, snapshot }) =>
    snapshot.dailyReference.available ? [[closeDate, snapshot.dailyReference.referenceMinor] as const] : [],
  ));
  const current = input.currentReference;
  if (current && !limits.has(current.date)) limits.set(current.date, current.referenceMinor);

  const cutoffSpend = byDate.get(input.cutoff)?.dailySpendMinor;
  const daysRemaining = Math.round(
    (Date.parse(input.endDate) - Date.parse(input.cutoff)) / 86_400_000,
  ) + 1;
  // Add back only the spending measured against this target. Bills and
  // adjustments have already changed safe cash and stay in the calculation.
  const liveDailyTarget = hasSpend && cutoffSpend !== undefined &&
    input.safeFlexibleMinor !== undefined && daysRemaining > 0
    ? Math.floor(Math.max(0, input.safeFlexibleMinor + cutoffSpend) / daysRemaining)
    : null;

  return {
    liveDaily: liveDailyTarget !== null && cutoffSpend !== undefined ? {
      targetMinor: liveDailyTarget,
      spentMinor: cutoffSpend,
      remainingMinor: liveDailyTarget - cutoffSpend,
    } : null,
    cutoff: input.cutoff,
    partialDay: input.cutoff === input.localToday && days.length > 0,
    sevenDay: hasSpend ? {
      days: recent.length,
      flexibleMinor: Math.round(sum("flexibleMinor", recent) / recent.length),
      coffeeMinor: Math.round(sum("coffeeMinor", recent) / recent.length),
    } : null,
    forecast: hasSpend ? {
      early: days.length < 7,
      coffeeMinor: Math.round(sum("coffeeMinor") * periodLength / days.length),
      wantsMinor: Math.round(wantMinor * periodLength / days.length),
    } : null,
    flexible: hasSpend ? {
      totalMinor: flexibleMinor,
      wantMinor,
      needMinor: sum("needMinor"),
      unclassifiedMinor: sum("unclassifiedMinor"),
      wantsWarning: flexibleMinor > 0 && wantMinor * 10 > flexibleMinor * 3,
    } : null,
    savings: input.savings && input.savings.targetMinor > 0 ? input.savings : null,
    dailySeries: days.map(({ date, dailySpendMinor }) => ({
      date,
      spendMinor: hasSpend ? dailySpendMinor : null,
      limitMinor: limits.get(date) ?? null,
    })),
  };
}
