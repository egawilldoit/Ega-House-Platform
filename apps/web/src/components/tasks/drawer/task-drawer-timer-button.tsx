"use client";

import { Play, Square } from "lucide-react";

import { useOptionalActiveTimer } from "@/components/timer/floating-timer/active-timer-provider";
import { isTaskCanceledStatus, isTaskCompletedStatus } from "@/lib/task-domain";
import type { TaskDrawerDetail } from "@/lib/services/task-service";

type TaskDrawerTimerButtonProps = {
  task: TaskDrawerDetail;
  /** Current drawer URL, so the action returns to the open task. */
  returnTo: string;
  /**
   * Canonical one-click start with switch semantics (#444). Passed from the
   * page like the task-list row control so the drawer never imports a server
   * action graph it cannot run in isolation.
   */
  switchTimerAction?: (formData: FormData) => void | Promise<void>;
};

/**
 * Mirrors the server's start guards before the request so a control that can
 * only fail is explained instead of submitted.
 */
export function getDrawerTimerStartBlockedReason(
  task: Pick<TaskDrawerDetail, "status" | "archived_at">,
): string | null {
  if (task.archived_at) return "Archived tasks cannot start timers.";
  if (isTaskCompletedStatus(task.status)) return "Completed tasks cannot start timers.";
  if (isTaskCanceledStatus(task.status)) return "Canceled tasks cannot start timers.";
  if (task.status === "review") {
    return "Move this task to In progress before starting a timer.";
  }
  return null;
}

/**
 * Header ▶/■ control for the selected task.
 *
 * Start reuses `switchTimerAction`, so an existing session for another task is
 * finalized and this task becomes the single active timer. Stop reuses the
 * canonical active-timer provider and its exact session id. When the drawer's
 * server projection says a session is open but the provider has no matching
 * snapshot, stopping is left to the timer pill rather than guessing an id.
 */
export function TaskDrawerTimerButton({
  task,
  returnTo,
  switchTimerAction,
}: TaskDrawerTimerButtonProps) {
  const activeTimer = useOptionalActiveTimer();
  const session = activeTimer?.session ?? null;
  const runningHere = session?.taskId === task.id;
  const otherTaskRunning = Boolean(session) && !runningHere;
  const serverSaysRunningHere = task.has_open_session && !session;

  if (runningHere) {
    const stopPending = Boolean(activeTimer?.stopPending);
    return (
      <button
        type="button"
        onClick={() => {
          if (session) activeTimer?.stopSession(session.sessionId);
        }}
        disabled={stopPending}
        aria-busy={stopPending || undefined}
        aria-label={`Stop timer for ${task.title}`}
        title={stopPending ? "Stopping…" : "Stop timer"}
        className="inline-flex size-7 items-center justify-center rounded-[var(--radius-sm)] text-[color:var(--status-healthy)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--ega-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ega-focus-outline)] disabled:opacity-60"
        data-testid="drawer-stop-timer"
      >
        <Square className="size-3.5 fill-current" aria-hidden="true" />
      </button>
    );
  }

  if (serverSaysRunningHere) {
    return (
      <button
        type="button"
        disabled
        aria-label={`Stop timer for ${task.title}`}
        title="Stop this timer from the timer pill."
        className="inline-flex size-7 items-center justify-center rounded-[var(--radius-sm)] text-[color:var(--ega-text-tertiary)] opacity-60"
        data-testid="drawer-stop-timer"
      >
        <Square className="size-3.5" aria-hidden="true" />
      </button>
    );
  }

  if (!switchTimerAction) return null;

  const blockedReason = getDrawerTimerStartBlockedReason(task);
  const title =
    blockedReason ??
    (otherTaskRunning
      ? `Switch timer to ${task.title}`
      : `Start timer for ${task.title}`);

  return (
    <form action={switchTimerAction} className="shrink-0">
      <input type="hidden" name="taskId" value={task.id} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <button
        type="submit"
        disabled={Boolean(blockedReason)}
        aria-label={`Start timer for ${task.title}`}
        title={title}
        className="inline-flex size-7 items-center justify-center rounded-[var(--radius-sm)] text-[color:var(--ega-text-secondary)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--ega-surface-hover)] hover:text-[color:var(--ega-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ega-focus-outline)] disabled:cursor-not-allowed disabled:opacity-40"
        data-testid="drawer-start-timer"
      >
        <Play className="size-3.5" aria-hidden="true" />
      </button>
    </form>
  );
}
