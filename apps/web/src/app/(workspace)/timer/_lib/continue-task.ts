import { isTaskCanceledStatus, isTaskCompletedStatus } from "@/lib/task-domain";

type ContinueHistoryRow = {
  taskId: string;
  taskTitle: string;
  projectName: string;
};

type ContinueTaskRow = {
  id: string;
  status: string;
};

type ContinueBreakdownRow = {
  taskId: string;
  durationSeconds: number;
};

export type TimerContinueCandidate = {
  taskId: string;
  taskTitle: string;
  projectName: string;
  /** Tracked seconds for this task in the current owner-local day. */
  todaySeconds: number;
  /** Lifetime tracked seconds for this task across all completed sessions. */
  totalSeconds: number;
};

/**
 * The task can be started from the Timer without an intermediate status move.
 *
 * Mirrors the start guards in `startTimerForTask`: archived tasks are already
 * absent from the Timer workspace list, completed/canceled tasks are excluded,
 * and `review` must return to in progress before a session can start.
 */
function isTimerStartEligible(task: ContinueTaskRow) {
  return (
    !isTaskCompletedStatus(task.status) &&
    !isTaskCanceledStatus(task.status) &&
    task.status !== "review"
  );
}

/**
 * Pick the most recently tracked task that can still be continued.
 *
 * `sessionHistory` is newest-first, so the first entry whose task is still
 * present and start-eligible wins. A completed or archived most-recent task is
 * skipped rather than disabling the one-click action.
 *
 * Coverage is honest by construction: today's slice comes from the canonical
 * today breakdown (absent means zero tracked today), and the lifetime total
 * comes from the all-session task total map loaded for these same task ids.
 */
export function getTimerContinueCandidate(input: {
  sessionHistory: readonly ContinueHistoryRow[];
  tasks: readonly ContinueTaskRow[];
  todayTaskBreakdown: readonly ContinueBreakdownRow[];
  taskTotalDurations: Readonly<Record<string, number | null | undefined>>;
}): TimerContinueCandidate | null {
  const eligibleById = new Map(
    input.tasks.filter(isTimerStartEligible).map((task) => [task.id, task] as const),
  );
  const todaySecondsByTask = new Map(
    input.todayTaskBreakdown.map((row) => [row.taskId, row.durationSeconds] as const),
  );

  for (const session of input.sessionHistory) {
    if (!eligibleById.has(session.taskId)) continue;

    const trackedTotal = input.taskTotalDurations[session.taskId];
    return {
      taskId: session.taskId,
      taskTitle: session.taskTitle,
      projectName: session.projectName,
      todaySeconds: Math.max(0, Math.floor(todaySecondsByTask.get(session.taskId) ?? 0)),
      totalSeconds:
        typeof trackedTotal === "number" && Number.isFinite(trackedTotal)
          ? Math.max(0, Math.floor(trackedTotal))
          : 0,
    };
  }

  return null;
}
