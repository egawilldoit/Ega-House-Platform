"use client";

import { useRef, useState } from "react";
import type { WorkAnalyticsReport } from "@ega/application/analytics/work-report";
import type { WorkDrilldownQuery, WorkDrilldownSlice } from "@ega/application/analytics/ports";
import { fetchWorkDrilldownAction } from "../actions";
import { AnalyticsDrilldownDrawer } from "./analytics-drilldown-drawer";
import { BarTrendChart } from "./charts/BarTrendChart";
import { TimingHeatmap, TIMING_DAY_LABELS } from "./charts/TimingHeatmap";
import { CapComparisonBars } from "./charts/CapComparisonBars";

import { DeltaPill, Metric, StatRow, panelClass as card, percent, shortDate } from "./analytics-panel";
import { ProportionalStrip } from "./charts/ProportionalStrip";
import { CHART_COLORS } from "./charts/chart-colors";

const duration = (seconds: number) => `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
const hourLabel = (hour: number) => `${String(hour).padStart(2, "0")}:00`;
const rowsClass = "mt-2 divide-y divide-[var(--ega-border)]";

export function WorkAnalyticsView({ report }: { report: WorkAnalyticsReport }) {
  const [allocation, setAllocation] = useState<"projects" | "goals" | "areas">("projects");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slice, setSlice] = useState<WorkDrilldownSlice | null>(null);
  const [title, setTitle] = useState("Sessions");
  const request = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  async function inspect(drilldown: WorkDrilldownQuery, label: string, trigger?: HTMLElement) {
    const id = ++request.current;
    opener.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setTitle(label); setSlice(null); setError(null); setLoading(true); setOpen(true);
    try {
      // This view only ever renders preset ranges (page normalizes selection);
      // "custom" reports arrive via MCP, not this action.
      const result = await fetchWorkDrilldownAction({ range: report.range === "custom" ? "30d" : report.range, actor: report.actor, drilldown });
      if (id !== request.current) return;
      if (result.ok) setSlice(result.slice); else setError(result.errorMessage);
    } catch { if (id === request.current) setError("Unable to load sessions right now."); }
    finally { if (id === request.current) setLoading(false); }
  }
  const weekly = report.range === "90d" || report.range === "ytd";
  const series = weekly ? report.weeklySeries.map((b) => ({ id: b.weekStart, label: shortDate(b.weekStart), value: b.trackedSeconds / 3600 })) : report.dailySeries.map((b) => ({ id: b.date, label: shortDate(b.date), value: b.trackedSeconds / 3600 }));
  const targets = report.dailySeries.map((b) => b.targetSeconds);
  const target = !weekly && targets.length && targets[0] !== null && targets.every((x) => x === targets[0]) ? (targets[0] ?? 0) / 3600 : undefined;
  const focus = report.focus, throughput = report.throughput, plan = report.planVsReality;
  const completedDelta = throughput.tasksCompleted - throughput.previousTasksCompleted;
  const { coreBlocks, estimateAccuracy } = plan;
  return <section aria-label="Work analytics" className="mt-4 space-y-4 text-[color:var(--ega-text)]">
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Metric label="Total Focus Time" value={duration(focus.totalTrackedSeconds)}>
        <p>{focus.activeDays} / {focus.dayCount} active days</p>
        <DeltaPill tone={focus.deltaSeconds > 0 ? "positive" : focus.deltaSeconds < 0 ? "negative" : "neutral"}>
          {focus.deltaSeconds > 0 ? "+" : ""}{focus.deltaPercent === null
            ? `${focus.deltaSeconds < 0 ? "−" : ""}${duration(Math.abs(focus.deltaSeconds))}`
            : percent(focus.deltaPercent)} vs previous
        </DeltaPill>
      </Metric>
      <Metric label="Daily Avg vs. Target" value={duration(focus.dailyAverageSeconds)}>
        <p>{duration(focus.dailyAveragePerActiveDaySeconds)} per active day</p>
        {focus.targetPacePercent !== null && <p>{percent(focus.targetPacePercent)} target pace</p>}
      </Metric>
      <Metric label="Deep Work Ratio" value={percent(focus.deepWorkRatioPercent)}>
        <p>{duration(focus.deepWorkSeconds)} deep · {duration(focus.fragmentedSeconds)} fragmented</p>
      </Metric>
      <Metric label="Tasks Completed" value={throughput.tasksCompleted}>
        <p>{percent(throughput.onTimeRatePercent)} on time</p>
        <DeltaPill tone={completedDelta > 0 ? "positive" : completedDelta < 0 ? "negative" : "neutral"}>
          {completedDelta > 0 ? "+" : ""}{completedDelta} vs previous
        </DeltaPill>
      </Metric>
    </div>
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <div className={card}><h2 className="mb-4 font-semibold">Focus Trend</h2><BarTrendChart data={series} referenceValue={target} referenceLabel="Target" formatValue={(v) => `${v.toFixed(1)}h`} onSelect={(d, _index, trigger) => { if (d.id) void inspect(weekly ? { kind: "week", weekStart: d.id } : { kind: "day", localDate: d.id }, d.label, trigger); }} /></div>
      <div className={card}><h2 className="mb-4 font-semibold">Timing Rhythm</h2><TimingHeatmap cells={report.timingMatrixMinutes.flatMap((row, dayOfWeek) => row.map((value, hour) => ({ dayOfWeek, hour, value })))} onSelect={(c) => void inspect({ kind: "heatmapCell", dayOfWeek: c.dayOfWeek, hour: c.hour }, `${TIMING_DAY_LABELS[c.dayOfWeek]} · ${hourLabel(c.hour)}–${hourLabel(c.hour + 1)}`)} /></div>
    </div>
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      <div className={card}>
        <h2 className="font-semibold">Allocation Split</h2>
        <div role="group" aria-label="Allocation type" className="my-3 flex max-w-full flex-wrap gap-2">
          {(["projects", "goals", "areas"] as const).map((key) => (
            <button key={key} type="button" aria-pressed={allocation === key} onClick={() => setAllocation(key)}
              className={`filter-pill capitalize${allocation === key ? " filter-pill-active" : ""}`}>
              {key}
            </button>
          ))}
        </div>
        <CapComparisonBars rows={report.allocation[allocation].map((row) => ({
          id: row.id, label: row.label, actual: row.trackedSeconds / 3600, cap: null,
          detail: `${percent(row.sharePercent)} share · ${percent(row.deltaPercent)} vs previous`,
        }))} formatValue={(value) => `${value.toFixed(1)}h`}
          onSelect={(row, trigger) => void inspect({ kind: allocation === "projects" ? "project" : allocation === "goals" ? "goal" : "area", id: row.id }, row.label, trigger)} />
      </div>
      <div className={card}>
        <h2 className="mb-3 font-semibold">Plan vs. Reality</h2>
        <ProportionalStrip ariaLabel="Core block breakdown" segments={[
          { id: "completed", label: "Completed", value: coreBlocks.completed, color: CHART_COLORS.positive },
          { id: "skipped", label: "Skipped", value: coreBlocks.skipped, color: CHART_COLORS.warm },
          { id: "planned", label: "Planned / active", value: coreBlocks.planned + coreBlocks.active, color: CHART_COLORS.neutral },
        ].filter((segment) => segment.value > 0)} />
        <dl className={rowsClass}>
          <StatRow label="Core blocks completed">{coreBlocks.completed} / {coreBlocks.total} · {percent(coreBlocks.adherencePercent)}</StatRow>
          <StatRow label="Tracked / budgeted">{coreBlocks.actualTrackedMinutes} / {coreBlocks.budgetMinutes} min</StatRow>
          <StatRow label="Tracked / estimated">{Math.round(estimateAccuracy.trackedSeconds / 60)} / {estimateAccuracy.estimateMinutes} min</StatRow>
          <StatRow label={`Accuracy · ${estimateAccuracy.estimatedTaskCount} estimated tasks`}>
            <DeltaPill tone="neutral">{percent(estimateAccuracy.accuracyPercent)}</DeltaPill>
          </StatRow>
        </dl>
      </div>
      <div className={card}>
        <h2 className="font-semibold">Throughput, Friction &amp; Sustainability</h2>
        <dl className={rowsClass}>
          <StatRow label="Created / completed">{throughput.tasksCreated} / {throughput.tasksCompleted}</StatRow>
          <StatRow label="Blocked tasks"><a href="/tasks?status=blocked" className="underline underline-offset-4">{throughput.blockedTaskCount}</a></StatRow>
          <StatRow label="Overtime">{throughput.checkins.totalOvertimeMinutes} min</StatRow>
          <StatRow label="Average personal time">{throughput.checkins.averagePersonalMinutes === null ? "—" : `${throughput.checkins.averagePersonalMinutes} min`}</StatRow>
          {throughput.checkins.overtimeReasonCounts.slice(0, 3).map((reason) => (
            <StatRow key={reason.reason} label={reason.reason}>{reason.count}</StatRow>
          ))}
        </dl>
      </div>
    </div>
    <AnalyticsDrilldownDrawer open={open} onOpenChange={(next) => { setOpen(next); if (!next) request.current++; }} onCloseAutoFocus={(event) => { if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus(); } }} title={title} subtitle={`Sessions · ${report.timezone}`} isLoading={loading} errorMessage={error} hasMore={slice?.hasMore ?? false} shownCount={slice?.rows.length}>
      {slice?.rows.length ? <ul className="divide-y divide-[var(--ega-border)]">{slice.rows.map((row) => <li key={row.id} className="py-3"><div className="flex justify-between gap-3"><a href="/tasks" className="font-medium underline">{row.taskTitle ?? "Untitled task"}</a><span className="font-mono tabular-nums">{duration(row.durationSeconds)}</span></div><p className="mt-1 text-sm text-[color:var(--ega-text-secondary)]">{[row.projectLabel, row.goalLabel].filter(Boolean).join(" · ")}</p><p className="mt-1 text-sm text-[color:var(--ega-text-secondary)]">{new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: report.timezone }).format(new Date(row.startedAtIso))}{report.actor === "all" ? ` · ${row.actorKind}` : ""} · <a href="/timer" className="underline">Timer</a></p></li>)}</ul> : null}
    </AnalyticsDrilldownDrawer>
  </section>;
}
