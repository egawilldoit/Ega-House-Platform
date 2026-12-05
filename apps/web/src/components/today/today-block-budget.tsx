"use client";

import type { WorkBlockBudget } from "@ega/application";
import type { DailyWorkBlock } from "@ega/domain";
import { useEffect, useState } from "react";

import { useSecondTick } from "@/lib/hooks/use-second-tick";

import { TodayBudgetReached } from "./today-budget-reached";

const taskSegmentColors = [
  "bg-[var(--tw-accent)]", "bg-[var(--status-healthy)]",
  "bg-[var(--ega-text-secondary)]", "bg-[var(--ega-text-tertiary)]",
];

export function TodayBlockBudget({ block, budget, taskTitles, now, runningTaskId, dayEnd }: {
  block: DailyWorkBlock;
  budget: WorkBlockBudget;
  taskTitles: Record<string, string>;
  now: number;
  runningTaskId?: string;
  dayEnd: number;
}) {
  // While a task runs, ride the shared 1s clock store (one synchronized tick
  // for every timer surface). While idle, a slow 15s cadence is enough to
  // advance the scheduled-window bar without per-second re-renders.
  const tickMs = useSecondTick(!!runningTaskId);
  const [idleClock, setIdleClock] = useState(now);
  useEffect(() => {
    if (runningTaskId) {
      return;
    }
    const tick = () => setIdleClock(Date.now());
    const interval = window.setInterval(tick, 15000);
    return () => window.clearInterval(interval);
  }, [runningTaskId]);
  const clock = runningTaskId ? tickMs || now : Math.max(idleClock, now);

  const addedSeconds = runningTaskId
    ? Math.max(0, Math.floor((Math.min(clock, dayEnd) - now) / 1000))
    : 0;
  const usedSeconds = budget.trackedSeconds + addedSeconds;
  const remainingSeconds = Math.max(0, block.budgetMinutes * 60 - usedSeconds);
  const overtimeSeconds = Math.max(0, usedSeconds - block.budgetMinutes * 60);
  const start = Date.parse(block.startsAt);
  const end = Date.parse(block.endsAt);
  const windowPercent = Math.min(100, Math.max(0, Math.round((Math.max(clock, now) - start) / (end - start) * 100)));
  const total = Math.max(block.budgetMinutes * 60, usedSeconds, 1);
  const taskSeconds = runningTaskId && addedSeconds > 0
    ? { ...budget.taskSeconds, [runningTaskId]: (budget.taskSeconds[runningTaskId] ?? 0) + addedSeconds }
    : budget.taskSeconds;
  const segments = Object.entries(taskSeconds);
  return (
    <div className="my-3 grid gap-2">
      <div className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
        <span>{Math.floor(usedSeconds / 60)} min of {block.budgetMinutes} min used</span>
        <span>{overtimeSeconds > 0 ? `+${Math.ceil(overtimeSeconds / 60)} min over` : `${Math.ceil(remainingSeconds / 60)} min left`}</span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-[var(--ega-border)]" aria-hidden="true">
        {segments.map(([taskId, seconds], index) => (
          <span key={taskId} title={taskTitles[taskId] ?? "Other task"}
            className={taskSegmentColors[index % taskSegmentColors.length]}
            style={{ width: `${seconds / total * 100}%` }} />
        ))}
      </div>
      {segments.length ? (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="Tracked time by task">
          {segments.map(([taskId, seconds], index) => (
            <li key={taskId} className="inline-flex items-center gap-1">
              <span aria-hidden="true" className={`size-2 rounded-full ${taskSegmentColors[index % taskSegmentColors.length]}`} />
              {taskTitles[taskId] ?? "Other task"} · {seconds < 60 ? "<1" : Math.floor(seconds / 60)} min
            </li>
          ))}
        </ul>
      ) : null}
      <span className="row-meta">Scheduled window</span>
      <div className="relative h-1.5 rounded-full bg-[var(--ega-border)]" role="progressbar"
        aria-label="Scheduled window elapsed" aria-valuemin={0} aria-valuemax={100} aria-valuenow={windowPercent}>
        <span className="absolute h-full rounded-full bg-[var(--ega-text-tertiary)]" style={{ width: `${windowPercent}%` }} />
        <span className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--ega-text)]" style={{ left: `${windowPercent}%` }} />
      </div>
      {block.budgetMinutes > 0 && remainingSeconds === 0 ? <TodayBudgetReached key={block.id} /> : null}
    </div>
  );
}
