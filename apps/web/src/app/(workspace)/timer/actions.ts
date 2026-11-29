"use server";

import { getTimerActionReturnPath } from "@/app/(workspace)/timer/return-path";
import {
  blockTask,
  markTaskDone,
  resumeTask,
} from "@/lib/services/task-transition-service";
import {
  createManualSession,
  deleteTimerSession,
  resolveOpenTimerSessionConflict,
  startTimerForTask,
  stopTimerSession,
  updateTimerSessionTimestamps,
} from "@/lib/services/timer-service";
import { getWebTimeContext } from "@/lib/services/time-context-service";
import {
  redirectWithWorkspaceFeedback,
  revalidateWorkspaceFor,
} from "@/lib/workspace/workspace-navigation";

function redirectToTimer(
  returnPath: string,
  options?: {
    errorMessage?: string;
    successMessage?: string;
    anchor?: string;
    stoppedTaskId?: string;
    taskId?: string;
    taskErrorMessage?: string;
    taskSuccessMessage?: string;
  },
): never {
  redirectWithWorkspaceFeedback(returnPath, {
    anchor: options?.anchor ? options.anchor.replace(/^#/, "") : undefined,
    clearStoppedTaskId: true,
    errorMessage: options?.errorMessage,
    stoppedTaskId: options?.stoppedTaskId,
    successMessage: options?.successMessage,
    taskId: options?.taskId,
    taskErrorMessage: options?.taskErrorMessage,
    taskSuccessMessage: options?.taskSuccessMessage,
  });
}

export async function startTimerAction(formData: FormData) {
  const returnPath = getTimerActionReturnPath(formData.get("returnTo"));
  const taskId = String(formData.get("taskId") ?? "").trim();
  const result = await startTimerForTask(taskId);
  if (result.errorMessage) {
    // Revalidate even on failure so a losing concurrent start immediately shows
    // the server's authoritative active session instead of a stale idle page.
    revalidateWorkspaceFor("timer", { returnTo: returnPath });
    redirectToTimer(returnPath, { errorMessage: result.errorMessage });
  }

  revalidateWorkspaceFor("timer", { returnTo: returnPath });
  redirectToTimer(returnPath);
}

/**
 * One-click ▶ start used by task rows, Ready to track and Recent sessions.
 *
 * Unlike `startTimerAction`, an existing session is finalized and the new task
 * becomes the single active session. The action still revalidates on failure so
 * a losing concurrent switch immediately shows the server's authoritative
 * active session.
 */
export async function switchTimerAction(formData: FormData) {
  const returnPath = getTimerActionReturnPath(formData.get("returnTo"));
  const taskId = String(formData.get("taskId") ?? "").trim();
  const result = await startTimerForTask(taskId, { switchFromActive: true });

  if (result.errorMessage) {
    revalidateWorkspaceFor("timer", { returnTo: returnPath });
    redirectToTimer(returnPath, {
      errorMessage: result.errorMessage,
      // The same ▶ control can live on /tasks, whose feedback row is keyed by
      // task id rather than the timer page's actionError channel.
      taskErrorMessage: result.errorMessage,
      taskId: taskId || undefined,
    });
  }

  revalidateWorkspaceFor("timer", { returnTo: returnPath });
  const outcome = "outcome" in result ? result.outcome : null;
  const successMessage =
    outcome === "already_active"
      ? "This task is already tracking."
      : outcome === "switched"
        ? "Timer switched to the new task."
        : "Timer started.";
  redirectToTimer(returnPath, {
    successMessage,
    taskSuccessMessage: successMessage,
    taskId: taskId || undefined,
  });
}

export async function stopTimerAction(formData: FormData) {
  const returnPath = getTimerActionReturnPath(formData.get("returnTo"));
  const submittedSessionId = String(formData.get("sessionId") ?? "").trim();
  const result = await stopTimerSession({ sessionId: submittedSessionId });
  if (result.errorMessage) {
    redirectToTimer(returnPath, { errorMessage: result.errorMessage });
  }

  revalidateWorkspaceFor("timer", { returnTo: returnPath });
  if (result.outcome === "already_stopped") {
    redirectToTimer(returnPath, { successMessage: "Timer was already stopped." });
  }
  redirectToTimer(returnPath, {
    successMessage: result.stoppedTaskId
      ? "Timer stopped. Choose the task outcome."
      : "Timer stopped.",
    stoppedTaskId: result.stoppedTaskId ?? undefined,
  });
}

export async function cancelTimerAction(formData: FormData) {
  const returnPath = getTimerActionReturnPath(formData.get("returnTo"));
  const submittedSessionId = String(formData.get("sessionId") ?? "").trim();
  const result = await stopTimerSession({ sessionId: submittedSessionId });
  if (result.errorMessage) {
    redirectToTimer(returnPath, { errorMessage: result.errorMessage });
  }

  revalidateWorkspaceFor("timer", { returnTo: returnPath });
  redirectToTimer(returnPath, {
    successMessage:
      result.outcome === "already_stopped" ? "Timer was already stopped." : "Timer cancelled.",
  });
}

type StoppedTimerOutcome = "done" | "in_progress" | "blocked" | "no_change";

type HandleStoppedTimerOutcomeDependencies = {
  markTaskDone: typeof markTaskDone;
  resumeTask: typeof resumeTask;
  blockTask: typeof blockTask;
};

const DEFAULT_STOPPED_TIMER_DEPENDENCIES: HandleStoppedTimerOutcomeDependencies = {
  markTaskDone,
  resumeTask,
  blockTask,
};

function parseStoppedTimerOutcome(value: unknown): StoppedTimerOutcome | null {
  const normalizedValue = String(value ?? "").trim();
  if (
    normalizedValue === "done" ||
    normalizedValue === "in_progress" ||
    normalizedValue === "blocked" ||
    normalizedValue === "no_change"
  ) {
    return normalizedValue;
  }

  return null;
}

export async function handleStoppedTimerOutcomeByTaskId(
  taskId: string,
  outcome: StoppedTimerOutcome,
  blockedReason: unknown = null,
  dependencies: HandleStoppedTimerOutcomeDependencies = DEFAULT_STOPPED_TIMER_DEPENDENCIES,
) {
  const normalizedTaskId = taskId.trim();
  if (!normalizedTaskId) {
    return { errorMessage: "Task update request is invalid." };
  }

  if (outcome === "no_change") {
    return { errorMessage: null };
  }

  if (outcome === "done") {
    return dependencies.markTaskDone(normalizedTaskId);
  }

  if (outcome === "in_progress") {
    return dependencies.resumeTask(normalizedTaskId);
  }

  const normalizedBlockedReason = String(blockedReason ?? "").trim();
  if (!normalizedBlockedReason) {
    return { errorMessage: "Blocked reason is required when status is Blocked." };
  }

  return dependencies.blockTask(normalizedTaskId, normalizedBlockedReason);
}

export async function completeStoppedTaskById(
  taskId: string,
  dependencies: HandleStoppedTimerOutcomeDependencies = DEFAULT_STOPPED_TIMER_DEPENDENCIES,
) {
  return handleStoppedTimerOutcomeByTaskId(
    taskId,
    "done",
    null,
    dependencies,
  );
}

export async function submitStoppedTimerOutcomeAction(formData: FormData) {
  const returnPath = getTimerActionReturnPath(formData.get("returnTo"));
  const taskId = String(formData.get("taskId") ?? "").trim();
  const outcome = parseStoppedTimerOutcome(formData.get("outcome"));

  if (!outcome) {
    redirectToTimer(returnPath, {
      errorMessage: "Choose a task outcome.",
      stoppedTaskId: taskId || undefined,
    });
  }

  const result = await handleStoppedTimerOutcomeByTaskId(
    taskId,
    outcome,
    formData.get("blockedReason"),
  );

  if (result.errorMessage) {
    redirectToTimer(returnPath, {
      errorMessage: result.errorMessage,
      stoppedTaskId: taskId || undefined,
    });
  }

  revalidateWorkspaceFor("timer", { returnTo: returnPath });
  redirectToTimer(returnPath, {
    successMessage:
      outcome === "no_change"
        ? "Timer stopped. Task status unchanged."
        : "Timer stopped. Task updated.",
  });
}

export async function resolveSessionConflictAction(formData: FormData) {
  const returnPath = getTimerActionReturnPath(formData.get("returnTo"));
  const result = await resolveOpenTimerSessionConflict();
  if (result.errorMessage) {
    redirectToTimer(returnPath, { errorMessage: result.errorMessage });
  }

  revalidateWorkspaceFor("timer", { returnTo: returnPath });
  redirectToTimer(returnPath);
}

export type UpdateSessionTimingFormState = {
  errorMessage: string | null;
  successMessage: string | null;
  sessionId: string | null;
};

export async function updateSessionTimingAction(
  _previous: UpdateSessionTimingFormState,
  formData: FormData,
): Promise<UpdateSessionTimingFormState> {
  const returnPath = getTimerActionReturnPath(formData.get("returnTo"));
  const sessionId = String(formData.get("sessionId") ?? "").trim();
  const startedAt = String(formData.get("startedAt") ?? "").trim();
  const endedAt = String(formData.get("endedAt") ?? "").trim();

  const result = await updateTimerSessionTimestamps({
    sessionId,
    startedAt,
    endedAt,
  });

  if (result.errorMessage) {
    return {
      errorMessage: result.errorMessage,
      successMessage: null,
      sessionId: sessionId || null,
    };
  }

  revalidateWorkspaceFor("timer", { returnTo: returnPath });
  return {
    errorMessage: null,
    successMessage: "Session timing updated.",
    sessionId: sessionId || null,
  };
}

export type CreateManualSessionFormState = {
  errorMessage: string | null;
  successMessage: string | null;
};

export async function createManualSessionAction(
  _previous: CreateManualSessionFormState,
  formData: FormData,
): Promise<CreateManualSessionFormState> {
  const returnPath = getTimerActionReturnPath(formData.get("returnTo"));

  let timezone: string;
  try {
    // The owner timezone is server-derived state, never a form field.
    timezone = (await getWebTimeContext()).timezone;
  } catch {
    return {
      errorMessage: "Unable to load your timezone right now. Try again.",
      successMessage: null,
    };
  }

  const result = await createManualSession(
    {
      taskId: String(formData.get("taskId") ?? ""),
      date: String(formData.get("date") ?? ""),
      mode: String(formData.get("mode") ?? ""),
      startTime: String(formData.get("startTime") ?? ""),
      endTime: String(formData.get("endTime") ?? ""),
      duration: String(formData.get("duration") ?? ""),
    },
    { timezone },
  );

  if (result.errorMessage) {
    return { errorMessage: result.errorMessage, successMessage: null };
  }

  revalidateWorkspaceFor("timer", { returnTo: returnPath });
  return { errorMessage: null, successMessage: "Session logged." };
}

export async function deleteTimerSessionAction(formData: FormData) {
  const returnPath = getTimerActionReturnPath(formData.get("returnTo"));
  const sessionId = String(formData.get("sessionId") ?? "").trim();
  const result = await deleteTimerSession({ sessionId });

  if (result.errorMessage) {
    redirectToTimer(returnPath, { errorMessage: result.errorMessage });
  }

  revalidateWorkspaceFor("timer", { returnTo: returnPath });
  redirectToTimer(returnPath, { successMessage: "Session deleted." });
}
