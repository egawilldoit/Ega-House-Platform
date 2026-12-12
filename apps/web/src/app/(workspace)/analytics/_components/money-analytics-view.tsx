"use client";

import { useRef, useState } from "react";
import type { MoneyAnalyticsReport } from "@ega/application/analytics/money-report";
import type { MoneyDrilldownQuery, MoneyDrilldownSlice } from "@ega/application/analytics/ports";
import { fetchMoneyDrilldownAction } from "../actions";
import { movementKindLabel } from "../../money/_components/money-format";
import { AnalyticsDrilldownDrawer } from "./analytics-drilldown-drawer";
import { DeltaPill, Metric, StatRow, panelClass, percent, shortDate } from "./analytics-panel";
import { BarTrendChart } from "./charts/BarTrendChart";
import { CapComparisonBars } from "./charts/CapComparisonBars";
import { ProportionalStrip } from "./charts/ProportionalStrip";
import { MadValue, MoneyPrivacyProvider, MoneyPrivacyToggle, useMoneyPrivacy } from "./money-privacy-context";
import { CHART_COLORS } from "./charts/chart-colors";

type AvailableReport = Extract<MoneyAnalyticsReport, { available: true }>;
type Inspection = {
  title: string;
  loading: boolean;
  error: string | null;
  slice: MoneyDrilldownSlice | null;
};
const rowsClass = "mt-2 divide-y divide-[var(--ega-border)]";
const titleClass = "mb-3 font-semibold";
const linkClass = "text-sm font-medium underline underline-offset-4";

export function MoneyAnalyticsView({ report }: { report: MoneyAnalyticsReport }) {
  if (!report.available) {
    return (
      <section aria-label="Money analytics" className={`mt-4 ${panelClass}`}>
        {report.reason === "uninitialized" ? (
          <>
            <p>Initialize a Money period to unlock period analytics.</p>
            <a href="/money" className={linkClass}>Open Money</a>
          </>
        ) : <p>This range exceeds the analytics row limit—try a shorter window.</p>}
      </section>
    );
  }
  return <MoneyPrivacyProvider><MoneyDashboard report={report} /></MoneyPrivacyProvider>;
}

function MoneyDashboard({ report }: { report: AvailableReport }) {
  const { formatVisibleMad } = useMoneyPrivacy();
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const request = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  const { window, cashflow, spendingSplit, dailyDiscipline, habits, fixedObligations } = report;
  const { mode, range } = window;

  async function inspect(drilldown: MoneyDrilldownQuery, title: string, trigger?: HTMLElement) {
    const id = ++request.current;
    const active = document.activeElement;
    opener.current = trigger ?? (active instanceof HTMLElement ? active : null);
    setInspection({ title, loading: true, error: null, slice: null });
    try {
      const result = await fetchMoneyDrilldownAction({ mode, range, drilldown });
      if (id !== request.current) return;
      setInspection({ title, loading: false, error: result.ok ? null : result.errorMessage, slice: result.ok ? result.slice : null });
    } catch {
      if (id === request.current) {
        setInspection({ title, loading: false, error: "Unable to load movements right now.", slice: null });
      }
    }
  }

  const trend = mode === "periods"
    ? report.periodSeries.map((period) => ({
      id: period.periodId, label: `${shortDate(period.startDate)} – ${shortDate(period.endDate)}`,
      value: period.expensesMinor, drilldown: { kind: "period", periodId: period.periodId } as const,
    }))
    : range === "30d"
      ? report.dailySeries.map((day) => ({
        id: day.date, label: shortDate(day.date), value: day.spendMinor,
        drilldown: { kind: "day", localDate: day.date } as const,
      }))
      : report.weeklySeries.map((week) => ({
        id: week.weekStart, label: shortDate(week.weekStart), value: week.spendMinor,
        drilldown: { kind: "week", weekStart: week.weekStart } as const,
      }));
  const comparison = cashflow.comparison?.netCashflowDeltaMinor;
  const { need, want } = spendingSplit.needVsWant;
  const coffee = habits.coffee;
  const ledger = inspection?.slice;

  return (
    <section aria-label="Money analytics" className="mt-4 space-y-4 text-[color:var(--ega-text)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[color:var(--ega-text-secondary)]">
          {window.mode === "periods"
            ? `${report.periodSeries.length} periods · through ${shortDate(window.localToday)}`
            : `${shortDate(window.startDate)} – ${shortDate(window.localToday)}`}
        </p>
        <MoneyPrivacyToggle />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Net Cashflow" value={<MadValue minor={cashflow.netCashflowMinor} />}>
          {comparison !== undefined && (
            <DeltaPill tone={comparison > 0 ? "positive" : comparison < 0 ? "negative" : "neutral"}>
              <MadValue minor={comparison} /> vs previous {mode === "periods" ? "period" : "window"}
            </DeltaPill>
          )}
          <p><MadValue minor={cashflow.inflowsMinor} /> in · <MadValue minor={cashflow.outflowsMinor} /> out</p>
        </Metric>
        <Metric label="Savings Rate" value={percent(cashflow.savingsRatePercent)}>
          <p><MadValue minor={cashflow.savingsTransferMinor} /> transferred</p>
          {cashflow.savingsTargetMinor !== null && <p>{percent(cashflow.savingsProgressPercent)} of <MadValue minor={cashflow.savingsTargetMinor} /> savings target</p>}
          {cashflow.emergencyTargetMinor !== null && <p>{percent(cashflow.emergencyUsedPercent)} of <MadValue minor={cashflow.emergencyTargetMinor} /> emergency target used</p>}
        </Metric>
        <Metric label="Need vs. Want" value={`${percent(need.percent)} / ${percent(want.percent)}`}>
          <ProportionalStrip ariaLabel="Need and want spending" formatValue={formatVisibleMad} segments={[
            { id: "need", label: "Need", value: need.amountMinor, color: CHART_COLORS.primary },
            { id: "want", label: "Want", value: want.amountMinor, color: CHART_COLORS.warm },
          ].filter((segment) => segment.value > 0)} />
          <p>{Object.entries(spendingSplit.purpose).map(([label, item]) => (
            <span key={label} className="mr-2 inline-block capitalize">{label} {percent(item.percent)}</span>
          ))}</p>
        </Metric>
        <Metric label="Daily Avg vs. Reference" value={<MadValue minor={dailyDiscipline.dailyAverageMinor} />}>
          <p>Reference <MadValue minor={dailyDiscipline.dailyReferenceMinor} /></p>
          <p>{percent(dailyDiscipline.closedUnderBudgetPercent)} under budget · {dailyDiscipline.comparableCloseCount} comparable closes</p>
          <p><MadValue minor={dailyDiscipline.weekdayAverageMinor} /> weekday · <MadValue minor={dailyDiscipline.weekendAverageMinor} /> weekend</p>
        </Metric>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className={panelClass}>
          <h2 className={titleClass}>Cashflow &amp; Daily Burn</h2>
          <BarTrendChart data={trend} ariaLabel={mode === "periods" ? "Spending by period" : "Daily burn"}
            formatValue={formatVisibleMad}
            referenceValue={mode === "calendar" && range === "30d" ? dailyDiscipline.dailyReferenceMinor ?? undefined : undefined}
            onSelect={(datum, index, trigger) => void inspect(trend[index].drilldown, datum.label, trigger)} />
        </div>
        <div className={panelClass}>
          <h2 className={titleClass}>Category Drift vs. Caps</h2>
          {report.categoryDrift.some((row) => row.capMinor !== null) && (
            <p className="mb-3 text-xs text-[color:var(--ega-text-secondary)]">Caps compare spending in the budget period. Window totals appear beside each category.</p>
          )}
          <CapComparisonBars rows={report.categoryDrift.map((row) => ({
            id: row.category, label: row.category,
            actual: row.capMinor === null ? row.actualMinor : row.capActualMinor, cap: row.capMinor,
            detail: [
              row.capMinor !== null ? `${formatVisibleMad(row.actualMinor)} in range` : null,
              row.deltaMinor !== null ? `${formatVisibleMad(row.deltaMinor)} vs previous` : null,
            ].filter(Boolean).join(" · "),
          }))} formatValue={formatVisibleMad}
            onSelect={(row, trigger) => void inspect({ kind: "category", category: row.id }, row.label, trigger)} />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className={panelClass}>
          <h2 className={titleClass}>Coffee Habit Tracker</h2>
          <dl className={rowsClass}>
            <StatRow label="Visits">{coffee.visitCount}</StatRow>
            <StatRow label="Total spend"><MadValue minor={coffee.spendMinor} /></StatRow>
            <StatRow label="Weekly avg visits">{coffee.weeklyAverageVisits?.toFixed(1) ?? "—"}{coffee.weeklyVisitLimit !== null && ` / ${coffee.weeklyVisitLimit}`}</StatRow>
            <StatRow label="Weekly avg spend"><MadValue minor={coffee.weeklyAverageSpendMinor} />{coffee.weeklySpendLimitMinor !== null && <> / <MadValue minor={coffee.weeklySpendLimitMinor} /></>}</StatRow>
          </dl>
          {coffee.weeklySeries.some((week) => week.overVisitLimit || week.overSpendLimit) && <DeltaPill tone="negative">Weekly limit exceeded</DeltaPill>}
        </div>
        <div className={panelClass}>
          <h2 className={titleClass}>Top Merchants &amp; Payment Mix</h2>
          {habits.topMerchants.length ? (
            <ul className={`${rowsClass} mb-4`}>
              {habits.topMerchants.map((merchant) => (
                <li key={merchant.label}>
                  <button type="button" className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 text-left text-sm hover:bg-[var(--ega-surface-hover)]"
                    onClick={(event) => void inspect({ kind: "merchant", label: merchant.label }, merchant.label, event.currentTarget)}>
                    <span className="min-w-0 break-words">{merchant.label}</span><MadValue minor={merchant.amountMinor} />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="mb-3 text-sm text-[color:var(--ega-text-secondary)]">No merchant spend in this range.</p>}
          <ProportionalStrip ariaLabel="Payment mix" formatValue={formatVisibleMad}
            segments={habits.paymentMix.filter((row) => row.amountMinor > 0).map((row) => ({
              id: row.method, label: movementKindLabel(row.method), value: row.amountMinor,
            }))} />
        </div>
        <div className={panelClass}>
          <h2 className={titleClass}>Fixed Obligations Load</h2>
          <p><MadValue minor={fixedObligations.totalMinor} /> · {percent(fixedObligations.obligationsLoadPercent)} of inflows</p>
          <dl className={rowsClass}>
            {(["paid", "pending", "overdue"] as const).map((state) => (
              <StatRow key={state} label={state[0].toUpperCase() + state.slice(1)}>
                {fixedObligations[state].count} · <MadValue minor={fixedObligations[state].amountMinor} />
              </StatRow>
            ))}
          </dl>
          <a href="/money/recurring" className={linkClass}>Recurring obligations</a>
        </div>
      </div>
      <AnalyticsDrilldownDrawer open={inspection !== null} title={inspection?.title ?? "Movements"}
        subtitle="Ledger movements"
        onOpenChange={(open) => { if (!open) { request.current++; setInspection(null); } }}
        onCloseAutoFocus={(event) => {
          if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus(); }
        }}
        isLoading={inspection?.loading ?? false} errorMessage={inspection?.error ?? null}
        hasMore={ledger?.hasMore ?? false} hasMoreLabel={`Showing ${ledger?.rows.length ?? 0} movements; more may be available.`}
        loadingLabel="Loading movements…" emptyLabel="No movements found.">
        {ledger?.rows.length ? (
          <>
            <ul className="divide-y divide-[var(--ega-border)]">
              {ledger.rows.map((row) => (
                <li key={row.id} className="py-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="min-w-0 break-words font-medium">{row.merchant || row.itemLabel || row.category || movementKindLabel(row.kind)}</span>
                    <MadValue minor={row.direction === "out" ? -row.amountMinor : row.amountMinor} />
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[color:var(--ega-text-secondary)]">
                    <time dateTime={row.bookingDate}>{shortDate(row.bookingDate)}</time>
                    {[row.category, row.needVsWant, row.paymentMethod].filter(Boolean).map((label, index) => (
                      <span key={index} className="rounded-full border border-[var(--ega-border)] px-2">{movementKindLabel(label ?? "")}</span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            <a href="/money" className={linkClass}>Open Money</a>
          </>
        ) : null}
      </AnalyticsDrilldownDrawer>
    </section>
  );
}
