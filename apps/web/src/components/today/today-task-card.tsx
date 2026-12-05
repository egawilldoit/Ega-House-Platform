import Link from "next/link";
import React from "react";

import { startTimerAction } from "@/app/(workspace)/timer/actions";
import {
  completeTodayTaskAction,
  markTodayTaskBlockedAction,
  removeTaskFromTodayAction,
  updateTodayTaskStatusAction,
} from "@/app/(workspace)/today/actions";
import { TaskDueDateLabel } from "@/components/tasks/task-due-date-label";
import { TimerStopForm } from "@/components/timer/timer-stop-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  formatTaskToken,
  isTaskCanceledStatus,
  isTaskCompletedStatus,
  TASK_STATUS_VALUES,
} from "@/lib/task-domain";
import { formatTaskEstimate } from "@/lib/task-estimate";
import { buildTaskDrawerLink } from "@/lib/task-drawer-url";
import type { TodayPlannerTask } from "@/lib/services/today-planner-service";
import { ChevronDown, ExternalLink } from "lucide-react";
import { TodayScheduledTimeRange } from "@/components/today/today-scheduled-time-range";

import { assignTaskSessionFormAction } from "@/app/(workspace)/today/work-block-actions";

type TodayTaskCardProps = {
  assignedBlockTitle?: string;
  task: TodayPlannerTask;
  returnTo: string;
  isCompleted?: boolean;
  activeTimerSessionId: string | null;
  startTimerLabel?: string;
  startTimerReturnTo?: string;
};

export function getTodayTaskHref(task: TodayPlannerTask) {
  if (task.projectSlug) {
    return `/tasks/projects/${task.projectSlug}#task-${task.id}`;
  }

  return `/tasks#task-${task.id}`;
}

export function getTodayTaskCardMeta(task: TodayPlannerTask) {
  const canRemoveFromToday = task.isPlannedForToday;
  const removeLabel = task.isDueToday && task.isPlannedForToday
    ? "Remove manual plan"
    : "Remove from Today";

  return {
    showDueTodayBadge: task.isDueToday,
    canRemoveFromToday,
    removeLabel,
  };
}

export function getTodayTaskStatusOptions(task: TodayPlannerTask) {
  return TASK_STATUS_VALUES.filter(
    (statusValue) =>
      statusValue !== "canceled" &&
      (statusValue !== "blocked" || task.status === "blocked"),
  );
}

export function canShowTodayTaskStartTimer(task: Pick<TodayPlannerTask, "status">) {
  // Review is a hand-off state: starting a timer requires an explicit return to
  // in progress, matching the timer service's guard.
  return (
    !isTaskCompletedStatus(task.status) &&
    !isTaskCanceledStatus(task.status) &&
    task.status !== "review"
  );
}

export function getTodayTaskStartTimerActionMeta(
  task: Pick<TodayPlannerTask, "status">,
  options: {
    fallbackReturnTo: string;
    label?: string;
    returnTo?: string;
  },
) {
  if (!canShowTodayTaskStartTimer(task)) {
    return null;
  }

  return {
    label: options.label ?? "Start timer",
    returnTo: options.returnTo ?? options.fallbackReturnTo,
  };
}

export function TodayTaskStartTimerForm({
  taskId,
  actionMeta,
}: {
  taskId: string;
  actionMeta: NonNullable<ReturnType<typeof getTodayTaskStartTimerActionMeta>>;
}) {
  return (
    <form action={startTimerAction}>
      <input type="hidden" name="taskId" value={taskId} />
      <input type="hidden" name="returnTo" value={actionMeta.returnTo} />
      <Button type="submit" size="sm" variant="default">
        {actionMeta.label}
      </Button>
    </form>
  );
}

export function getTodayTaskScheduledRange(task: Pick<TodayPlannerTask, "scheduledStartAt" | "scheduledEndAt">) {
  if (!task.scheduledStartAt || !task.scheduledEndAt) {
    return null;
  }

  const start = new Date(task.scheduledStartAt);
  const end = new Date(task.scheduledEndAt);

  if (Number.isNaN(start.valueOf()) || Number.isNaN(end.valueOf()) || start >= end) {
    return null;
  }

  return {
    startAt: task.scheduledStartAt,
    endAt: task.scheduledEndAt,
  };
}

export function TodayTaskCard({
  task,
  returnTo,
  isCompleted = false,
  assignedBlockTitle,
  activeTimerSessionId,
  startTimerLabel,
  startTimerReturnTo,
}: TodayTaskCardProps) {
  const isActiveTimerTask = task.hasActiveTimer ? activeTimerSessionId : null;
  const cardMeta = getTodayTaskCardMeta(task);
  const statusOptions = getTodayTaskStatusOptions(task);
  const description = task.description?.trim();
  const startTimerMeta = getTodayTaskStartTimerActionMeta(task, {
    fallbackReturnTo: returnTo,
    label: startTimerLabel,
    returnTo: startTimerReturnTo,
  });
  const taskCanStartTimer = Boolean(startTimerMeta);
  const scheduledRange = getTodayTaskScheduledRange(task);

  return (
    <article
      id={`today-task-${task.id}`}
      className={`task-row ${task.hasActiveTimer ? "task-row-active" : ""} ${
        isCompleted ? "task-row-completed" : ""
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-start gap-2">
            <h3 className="task-row-title min-w-0 truncate">
              {/* Same selected-task drawer as /tasks; the URL keeps Today's
                  filters and returns here on close. */}
              <Link
                href={buildTaskDrawerLink(returnTo, task.id)}
                className="hover:underline focus-visible:outline-[var(--ega-focus-outline)] focus-visible:outline-offset-2"
              >
                {task.title}
              </Link>
            </h3>
            {task.hasActiveTimer ? <Badge tone="active">Active timer</Badge> : null}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusBadge status={task.status} />
            <Badge tone="muted">{formatTaskToken(task.priority)}</Badge>
            {cardMeta.showDueTodayBadge ? <Badge tone="info">Due today</Badge> : null}
            {task.focusRank ? <Badge tone="info">Pinned #{task.focusRank}</Badge> : null}
          </div>
          <p className="mt-2 text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
            {task.projectName}
            {task.goalTitle ? ` · ${task.goalTitle}` : ""}
          </p>
          {description ? (
            <p className="mt-2 max-w-[70ch] text-[length:var(--text-body)] leading-[var(--leading-relaxed)] text-[color:var(--ega-text-secondary)]">
              {description}
            </p>
          ) : null}
          {task.status === "blocked" && task.blockedReason?.trim() ? (
            <p className="feedback-block feedback-block-error mt-2">
              Blocked: {task.blockedReason.trim()}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <TaskDueDateLabel dueDate={task.dueDate} status={task.status} />
            {task.estimateMinutes ? (
              <Badge tone="muted">Est. {formatTaskEstimate(task.estimateMinutes)}</Badge>
            ) : null}
          </div>
          {scheduledRange ? (
            <TodayScheduledTimeRange startAt={scheduledRange.startAt} endAt={scheduledRange.endAt} />
          ) : null}
        </div>
      </div>

      <div className="task-row-actions">
        <div className="flex flex-wrap items-center gap-1.5">
          {isActiveTimerTask ? (
            <TimerStopForm sessionId={isActiveTimerTask} returnTo={returnTo} size="sm" />
          ) : startTimerMeta ? (
            <TodayTaskStartTimerForm taskId={task.id} actionMeta={startTimerMeta} />
          ) : null}

          {taskCanStartTimer ? (
            <form action={completeTodayTaskAction}>
              <input type="hidden" name="taskId" value={task.id} />
              <input type="hidden" name="returnTo" value={returnTo} />
              <PendingSubmitButton type="submit" size="sm" variant="muted" pendingLabel="Marking done...">
                Mark done
              </PendingSubmitButton>
            </form>
          ) : null}
        </div>

        <details className="action-overflow">
          <summary className="filter-pill">
            More
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </summary>
          <div className="action-overflow-menu">
            <div className="space-y-2">
              <form action={updateTodayTaskStatusAction} className="space-y-2">
                <input type="hidden" name="taskId" value={task.id} />
                <input type="hidden" name="returnTo" value={returnTo} />
                <select
                  name="status"
                  defaultValue={task.status}
                  aria-label={`Change status for ${task.title}`}
                  className="input-instrument min-h-8 w-full px-2 py-0 text-[10px] uppercase tracking-[0.14em]"
                >
                  {statusOptions.map((statusValue) => (
                    <option key={statusValue} value={statusValue}>
                      {formatTaskToken(statusValue)}
                    </option>
                  ))}
                </select>
                <PendingSubmitButton
                  type="submit"
                  size="sm"
                  variant="ghost"
                  className="w-full justify-center"
                  pendingLabel="Saving..."
                >
                  Set status
                </PendingSubmitButton>
              </form>

              {assignedBlockTitle ? (
                <form action={assignTaskSessionFormAction} className="space-y-1">
                  <input type="hidden" name="taskId" value={task.id} />
                  <p className="row-meta">Assigned to {assignedBlockTitle}.</p>
                  <PendingSubmitButton type="submit" size="sm" variant="ghost">Remove from block</PendingSubmitButton>
                </form>
              ) : null}
              {cardMeta.canRemoveFromToday ? (
                <form action={removeTaskFromTodayAction}>
                  <input type="hidden" name="taskId" value={task.id} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  {assignedBlockTitle ? <input type="hidden" name="keepBlock" value="1" /> : null}
                  <PendingSubmitButton
                    type="submit"
                    size="sm"
                    variant="ghost"
                    className="w-full justify-center"
                    aria-label={`${cardMeta.removeLabel} for ${task.title}`}
                    pendingLabel="Clearing..."
                  >
                    {cardMeta.removeLabel}
                  </PendingSubmitButton>
                </form>
              ) : null}

              {task.status !== "blocked" && taskCanStartTimer ? (
                <form action={markTodayTaskBlockedAction} className="space-y-2">
                  <input type="hidden" name="taskId" value={task.id} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <label className="form-label" htmlFor={`blocked-reason-${task.id}`}>
                    Blocked reason
                  </label>
                  <textarea
                    id={`blocked-reason-${task.id}`}
                    name="blockedReason"
                    required
                    rows={3}
                    minLength={2}
                    className="input-instrument min-h-20 w-full resize-y px-2 py-2 text-xs normal-case tracking-normal"
                    placeholder="What is blocking this?"
                  />
                  <Button type="submit" size="sm" variant="ghost" className="w-full justify-center">
                    Mark blocked
                  </Button>
                </form>
              ) : null}

              <Link
                href={getTodayTaskHref(task)}
                className="btn-instrument btn-instrument-muted flex h-8 w-full items-center justify-center px-3 text-xs"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Open task
              </Link>
            </div>
          </div>
        </details>
      </div>
    </article>
  );
}
