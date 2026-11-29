import type { WorkBlockBudget } from "@ega/application";
import type { DailyWorkBlock } from "@ega/domain";
import Link from "next/link";
import type { ReactNode } from "react";

import { startTimerAction, stopTimerAction, switchTimerAction } from "@/app/(workspace)/timer/actions";
import { completeTodayTaskAction } from "@/app/(workspace)/today/actions";
import { LiveDuration } from "@/components/timer/live-duration";
import { Badge } from "@/components/ui/badge";
import { Kbd } from "@/components/ui/kbd";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import type { TodayPlannerTask } from "@/lib/services/today-planner-service";
import { buildTaskDrawerLink } from "@/lib/task-drawer-url";
import { isTaskCompletedStatus } from "@/lib/task-domain";
import { TodayBudgetReached } from "./today-budget-reached";
import { TodayCockpitShortcuts } from "./today-cockpit-shortcuts";

type FocusTask = Pick<TodayPlannerTask, "id" | "title" | "projectName"> & { completed: boolean };
type ActiveTimer = { sessionId: string; startedAt?: string };
type TaskActionProps = { taskId: string; returnTo: string };

function DoneAction({ taskId, returnTo }: TaskActionProps) {
  return (
    <form action={completeTodayTaskAction}>
      <input type="hidden" name="taskId" value={taskId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <PendingSubmitButton type="submit" size="sm" variant="secondary">
        Done
      </PendingSubmitButton>
    </form>
  );
}

function StartAction({
  taskId,
  returnTo,
  switchFromActive,
  shortcut,
  label,
  workBlockId,
}: TaskActionProps & {
  switchFromActive: boolean;
  shortcut?: "Space" | "S";
  label: string;
  workBlockId?: string;
}) {
  return (
    <form action={switchFromActive ? switchTimerAction : startTimerAction}>
      {workBlockId ? <input type="hidden" name="workBlockId" value={workBlockId} /> : null}
      <input type="hidden" name="taskId" value={taskId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <PendingSubmitButton
        type="submit"
        size="sm"
        variant={shortcut === "Space" ? "primary" : "secondary"}
        aria-keyshortcuts={shortcut}
        pendingLabel="Starting..."
      >
        {label}
        {shortcut ? <Kbd aria-hidden="true">{shortcut}</Kbd> : null}
      </PendingSubmitButton>
    </form>
  );
}

export function TodayNowPanel({
  task,
  tasks,
  activeTimer,
  timerUnavailable,
  returnTo,
  ownerId,
  workBlockHeader,
  blockBudget,
  workBlockId,
}: {
  task: FocusTask | null;
  tasks: TodayPlannerTask[];
  activeTimer: ActiveTimer | null;
  timerUnavailable: boolean;
  returnTo: string;
  ownerId: string;
  workBlockHeader?: ReactNode;
  blockBudget?: ReactNode;
  workBlockId?: string;
}) {
  const visibleUpNext = tasks.filter((candidate) => candidate.id !== task?.id).slice(0, 7);
  const nextTask = visibleUpNext.find(
    (candidate) => candidate.status === "todo" || candidate.status === "in_progress",
  );

  return (
    <div className="min-w-0" data-today-now="" data-testid="today-now">
      <TodayCockpitShortcuts ownerId={ownerId} />
      {workBlockHeader}
      {blockBudget}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {workBlockHeader ? null : <h2 className="font-medium">Now</h2>}
        <Badge tone={activeTimer ? "active" : "muted"}>
          {activeTimer ? "Timer running" : timerUnavailable ? "Timer unavailable" : task ? "Ready to start" : "No focus task"}
        </Badge>
      </div>
      {task ? (
        <>
          <h3 className="mt-3 break-words">
            <Link className="hover:underline" href={buildTaskDrawerLink(returnTo, task.id)}>
              {task.title}
            </Link>
          </h3>
          {task.projectName ? <p className="row-meta">{task.projectName}</p> : null}
          {activeTimer?.startedAt ? (
            <LiveDuration className="mt-3" startedAt={activeTimer.startedAt} />
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            {activeTimer ? (
              <form action={stopTimerAction}>
                <input type="hidden" name="sessionId" value={activeTimer.sessionId} />
                <input type="hidden" name="returnTo" value={returnTo} />
                <PendingSubmitButton type="submit" size="sm" variant="danger" aria-keyshortcuts="Space" pendingLabel="Stopping...">
                  Stop timer <Kbd aria-hidden="true">Space</Kbd>
                </PendingSubmitButton>
              </form>
            ) : !task.completed && !timerUnavailable ? (
              <StartAction workBlockId={workBlockId} taskId={task.id} returnTo={returnTo} switchFromActive={false} shortcut="Space" label="Start timer" />
            ) : null}
            {nextTask && !timerUnavailable ? (
              <StartAction workBlockId={workBlockId} taskId={nextTask.id} returnTo={returnTo} switchFromActive={Boolean(activeTimer)} shortcut="S" label="Switch task" />
            ) : null}
            {!task.completed ? <DoneAction taskId={task.id} returnTo={returnTo} /> : null}
          </div>
        </>
      ) : (
        <p className="mt-3">
          No actionable task ready. <Link className="underline" href="/tasks">Open tasks</Link>
        </p>
      )}
      <section className="tw-now-queue" aria-label="Next" data-testid="today-focus-queue">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-medium">Next</h4>
          <Badge tone="muted" data-testid="today-focus-queue-count">{visibleUpNext.length}</Badge>
        </div>
        {visibleUpNext.length > 0 ? (
          <ul className="rows">
            {visibleUpNext.map((candidate) => {
              const completed = isTaskCompletedStatus(candidate.status);
              return (
                <li key={candidate.id} className="row items-start">
                  <div className="row-main">
                    <Link className="row-title break-words hover:underline" href={buildTaskDrawerLink(returnTo, candidate.id)}>
                      {candidate.title}
                    </Link>
                    <div className="row-meta">{candidate.projectName}</div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {candidate.hasActiveTimer ? <Badge tone="active">Running</Badge> : null}
                    {completed ? <Badge tone="success">Done</Badge> : (
                      <>
                        {!candidate.hasActiveTimer && !timerUnavailable ? (
                          <StartAction workBlockId={workBlockId} taskId={candidate.id} returnTo={returnTo} switchFromActive={Boolean(activeTimer)} label="Start" />
                        ) : null}
                        <DoneAction taskId={candidate.id} returnTo={returnTo} />
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <p className="row-meta mt-2">Queue is empty.</p>}
      </section>
    </div>
  );
}


const taskSegmentColors = [
  "bg-[var(--tw-accent)]", "bg-[var(--status-healthy)]",
  "bg-[var(--ega-text-secondary)]", "bg-[var(--ega-text-tertiary)]",
];

export function TodayBlockBudget({ block, budget, taskTitles, now }: {
  block: DailyWorkBlock;
  budget: WorkBlockBudget;
  taskTitles: Record<string, string>;
  now: number;
}) {
  const start = Date.parse(block.startsAt);
  const end = Date.parse(block.endsAt);
  const windowPercent = Math.min(100, Math.max(0, Math.round((now - start) / (end - start) * 100)));
  const total = Math.max(block.budgetMinutes * 60, budget.trackedSeconds, 1);
  const segments = Object.entries(budget.taskSeconds);
  return (
    <div className="my-3 grid gap-2">
      <div className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
        <span>{Math.floor(budget.trackedSeconds / 60)} min of {block.budgetMinutes} min used</span>
        <span>{budget.overtimeSeconds > 0 ? `+${Math.ceil(budget.overtimeSeconds / 60)} min over` : `${Math.ceil(budget.remainingSeconds / 60)} min left`}</span>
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
      {block.budgetMinutes > 0 && budget.remainingSeconds === 0 ? <TodayBudgetReached key={block.id} /> : null}
    </div>
  );
}
