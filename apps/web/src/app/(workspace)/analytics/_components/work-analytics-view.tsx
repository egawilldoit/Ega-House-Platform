"use client";

import { useRef, useState } from "react";
import type { WorkAnalyticsReport } from "@ega/application/analytics/work-report";
import type { WorkDrilldownQuery, WorkDrilldownSlice } from "@ega/application/analytics/ports";
import { fetchWorkDrilldownAction } from "../actions";
import { AnalyticsDrilldownDrawer } from "./analytics-drilldown-drawer";
import { BarTrendChart } from "./charts/BarTrendChart";
import { TimingHeatmap } from "./charts/TimingHeatmap";
import { CapComparisonBars } from "./charts/CapComparisonBars";

const duration = (seconds: number) => `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
const percent = (value: number | null) => value === null ? "—" : `${Math.round(value)}%`;
const card = "min-w-0 border border-[#E8E8EB] bg-white p-4";

export function WorkAnalyticsView({ report }: { report: WorkAnalyticsReport }) {
  const [allocation, setAllocation] = useState<"projects" | "goals" | "areas">("projects");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slice, setSlice] = useState<WorkDrilldownSlice | null>(null);
  const [title, setTitle] = useState("Sessions");
  const request = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  async function inspect(drilldown: WorkDrilldownQuery, label: string) {
    const id = ++request.current;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTitle(label); setSlice(null); setError(null); setLoading(true); setOpen(true);
    try {
      const result = await fetchWorkDrilldownAction({ range: report.range, actor: report.actor, drilldown });
      if (id !== request.current) return;
      if (result.ok) setSlice(result.slice); else setError(result.errorMessage);
    } catch { if (id === request.current) setError("Unable to load sessions right now."); }
    finally { if (id === request.current) setLoading(false); }
  }
  const weekly = report.range === "90d" || report.range === "ytd";
  const series = weekly ? report.weeklySeries.map((b) => ({ id: b.weekStart, label: b.weekStart, value: b.trackedSeconds / 3600 })) : report.dailySeries.map((b) => ({ id: b.date, label: b.date, value: b.trackedSeconds / 3600 }));
  const targets = report.dailySeries.map((b) => b.targetSeconds);
  const target = !weekly && targets.length && targets[0] !== null && targets.every((x) => x === targets[0]) ? (targets[0] ?? 0) / 3600 : undefined;
  const focus = report.focus, throughput = report.throughput, plan = report.planVsReality;
  return <section aria-label="Work analytics" className="mt-4 space-y-4 text-[#0B0B0C]">
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {[
        ["Total Focus Time", duration(focus.totalTrackedSeconds), `${focus.activeDays} / ${focus.dayCount} active days · ${focus.deltaPercent === null ? `${focus.deltaSeconds >= 0 ? "+" : "−"}${duration(Math.abs(focus.deltaSeconds))}` : percent(focus.deltaPercent)} vs previous`],
        ["Daily Avg vs. Target", duration(focus.dailyAverageSeconds), `${duration(focus.dailyAveragePerActiveDaySeconds)} per active day · ${percent(focus.targetPacePercent)} target pace`],
        ["Deep Work Ratio", percent(focus.deepWorkRatioPercent), `${duration(focus.deepWorkSeconds)} deep · ${duration(focus.fragmentedSeconds)} fragmented`],
        ["Tasks Completed", String(throughput.tasksCompleted), `${throughput.tasksCompleted - throughput.previousTasksCompleted >= 0 ? "+" : ""}${throughput.tasksCompleted - throughput.previousTasksCompleted} vs previous · ${percent(throughput.onTimeRatePercent)} on time`],
      ].map(([label, value, detail]) => <div key={label} className={card}><h2 className="text-sm text-[#71717A]">{label}</h2><p className="mt-2 font-mono text-2xl tabular-nums">{value}</p><p className="mt-2 text-xs text-[#71717A]">{detail}</p></div>)}
    </div>
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <div className={card}><h2 className="mb-4 font-semibold">Focus Trend</h2><BarTrendChart data={series} referenceValue={target} referenceLabel="Target" formatValue={(v) => `${v.toFixed(1)}h`} onSelect={(d) => { if (d.id) void inspect(weekly ? { kind: "week", weekStart: d.id } : { kind: "day", localDate: d.id }, d.label); }} /></div>
      <div className={card}><h2 className="mb-4 font-semibold">Timing Rhythm</h2><TimingHeatmap cells={report.timingMatrixMinutes.flatMap((row, dayOfWeek) => row.map((value, hour) => ({ dayOfWeek, hour, value })))} onSelect={(c) => void inspect({ kind: "heatmapCell", dayOfWeek: c.dayOfWeek, hour: c.hour }, "Timing rhythm")} /></div>
    </div>
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      <div className={card}><h2 className="font-semibold">Allocation Split</h2><div className="my-3 flex gap-3">{(["projects", "goals", "areas"] as const).map((key) => <button key={key} type="button" aria-pressed={allocation === key} onClick={() => setAllocation(key)} className="min-h-11 capitalize underline-offset-4 aria-pressed:underline">{key}</button>)}</div><CapComparisonBars rows={report.allocation[allocation].map((r) => ({ id: r.id, label: `${r.label} · ${percent(r.sharePercent)} · ${percent(r.deltaPercent)}`, actual: r.trackedSeconds / 3600, cap: null }))} formatValue={(v) => `${v.toFixed(1)}h`} onSelect={(row) => void inspect({ kind: allocation === "projects" ? "project" : allocation === "goals" ? "goal" : "area", id: row.id }, row.label)} /></div>
      <div className={card}><h2 className="font-semibold">Plan vs. Reality</h2><p className="mt-3">{plan.coreBlocks.completed} / {plan.coreBlocks.total} core blocks · {percent(plan.coreBlocks.adherencePercent)} adherence</p><p>{plan.coreBlocks.skipped} skipped</p><p>{plan.coreBlocks.actualTrackedMinutes} / {plan.coreBlocks.budgetMinutes} minutes tracked / budgeted</p><p className="mt-3">{plan.estimateAccuracy.estimatedTaskCount} estimated tasks · {plan.estimateAccuracy.estimateMinutes}m estimated / {Math.round(plan.estimateAccuracy.trackedSeconds / 60)}m tracked · {percent(plan.estimateAccuracy.accuracyPercent)} accuracy</p></div>
      <div className={card}><h2 className="font-semibold">Throughput, Friction &amp; Sustainability</h2><p className="mt-3">{throughput.tasksCreated} created · {throughput.tasksCompleted} completed</p><p><a href="/tasks?status=blocked" className="underline">{throughput.blockedTaskCount} blocked</a></p><p>{throughput.checkins.totalOvertimeMinutes}m overtime · {throughput.checkins.averagePersonalMinutes === null ? "—" : `${throughput.checkins.averagePersonalMinutes}m`} average personal time</p><p>{throughput.checkins.overtimeReasonCounts.slice(0, 3).map((r) => `${r.reason} (${r.count})`).join(", ")}</p></div>
    </div>
    <AnalyticsDrilldownDrawer open={open} onOpenChange={(next) => { setOpen(next); if (!next) request.current++; }} onCloseAutoFocus={(event) => { if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus(); } }} title={title} subtitle={`Sessions · ${report.timezone}`} isLoading={loading} errorMessage={error} hasMore={slice?.hasMore ?? false} shownCount={slice?.rows.length}>
      {slice?.rows.length ? <ul className="divide-y divide-[#E8E8EB]">{slice.rows.map((row) => <li key={row.id} className="py-3"><div className="flex justify-between gap-3"><a href="/tasks" className="font-medium underline">{row.taskTitle ?? "Untitled task"}</a><span className="font-mono tabular-nums">{duration(row.durationSeconds)}</span></div><p className="mt-1 text-sm text-[#71717A]">{[row.projectLabel, row.goalLabel].filter(Boolean).join(" · ")}</p><p className="mt-1 text-sm text-[#71717A]">{new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: report.timezone }).format(new Date(row.startedAtIso))}{report.actor === "all" ? ` · ${row.actorKind}` : ""} · <a href="/timer" className="underline">Timer</a></p></li>)}</ul> : null}
    </AnalyticsDrilldownDrawer>
  </section>;
}
