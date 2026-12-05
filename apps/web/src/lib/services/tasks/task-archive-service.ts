import { isTaskCompletedStatus } from "@/lib/task-domain";
import { getVerifiedUserId } from "@/lib/services/auth-service";
import { enqueueCalendarSyncJob } from "@/lib/services/calendar-sync-service";
import { stopActiveTimerSessionsForTask } from "@/lib/services/timer-service";

import { type SupabaseServerClient, isTasksArchivedAtMissing, resolveSupabaseClient } from "./task-service-core";

export async function updateTaskArchiveState(
  taskId: string,
  archived: boolean,
  options?: { supabase?: SupabaseServerClient; updatedAtIso?: string },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const normalizedTaskId = taskId.trim();
  const updatedAtIso = options?.updatedAtIso ?? new Date().toISOString();

  if (!normalizedTaskId) {
    return { errorMessage: "Task archive request is invalid." };
  }

  const { data: task, error: taskError } = await supabase
    .from("tasks")
    .select("id, owner_user_id, archived_at, status, updated_at")
    .eq("id", normalizedTaskId)
    .maybeSingle();

  if (taskError && isTasksArchivedAtMissing(taskError)) {
    return { errorMessage: "Unable to archive task right now." };
  }

  if (taskError) {
    return { errorMessage: "Unable to load task right now." };
  }

  if (!task) {
    return { errorMessage: "Task was not found or is no longer available." };
  }

  if (archived) {
    const activeSessionResult = await supabase
      .from("task_sessions")
      .select("id")
      .eq("task_id", normalizedTaskId)
      .is("ended_at", null)
      .limit(1);

    if (activeSessionResult.error) {
      return { errorMessage: "Unable to validate timer sessions for this task right now." };
    }

    if ((activeSessionResult.data ?? []).length > 0) {
      return { errorMessage: "Stop the active timer before archiving this task." };
    }
  }

  const archivedBy = archived ? await getVerifiedUserId({ supabase }) : null;

  // Restoring a canceled task must return it to active work in the same write.
  // Leaving `canceled` would clear the archive flag but keep the task invisible
  // to the active queue, which is neither a restore nor a cancel.
  const restoringCanceled =
    !archived && task.status === "canceled";
  const expectedUpdatedAt = String(task.updated_at ?? "").trim();

  let updateQuery = supabase
    .from("tasks")
    .update({
      archived_at: archived ? updatedAtIso : null,
      archived_by: archivedBy,
      focus_rank: archived ? null : undefined,
      ...(restoringCanceled
        ? { status: "todo", planned_for_date: null, completed_at: null }
        : {}),
      updated_at: updatedAtIso,
    })
    .eq("id", normalizedTaskId);
  // The read eligibility check is only a snapshot: pin the status reset to the
  // version that was checked so a concurrent completion is never overwritten.
  if (restoringCanceled && expectedUpdatedAt) {
    updateQuery = updateQuery.eq("updated_at", expectedUpdatedAt);
  }
  const { data: updated, error } = await updateQuery
    .select("id")
    .maybeSingle();

  if (error) {
    return { errorMessage: "Unable to update task archive right now." };
  }

  if (!updated) {
    return {
      errorMessage: restoringCanceled
        ? "This task changed since you opened it. Restore was not applied. Reload and try again."
        : "Unable to update task archive right now.",
    };
  }

  await enqueueCalendarSyncJob(
    {
      taskId: normalizedTaskId,
      ownerUserId: task.owner_user_id,
      operation: archived ? "delete" : "upsert",
    },
    { supabase, nowIso: updatedAtIso },
  );

  return { errorMessage: null };
}

export async function archiveTask(
  taskId: string,
  options?: { supabase?: SupabaseServerClient; updatedAtIso?: string },
) {
  return updateTaskArchiveState(taskId, true, options);
}

export async function unarchiveTask(
  taskId: string,
  options?: { supabase?: SupabaseServerClient; updatedAtIso?: string },
) {
  return updateTaskArchiveState(taskId, false, options);
}

/**
 * Cancel and archive in one owner-scoped write.
 *
 * Canceled work is terminal and must leave every active projection, so the
 * status, archive timestamp and Today plan are written together. A running
 * timer is stopped first through the canonical session writer; if that fails the
 * task is left untouched so the owner never gets an orphaned session against an
 * archived task. Calendar removal is queued like every other archive so the
 * external event cannot outlive the canceled task.
 */
export async function cancelAndArchiveTask(
  taskId: string,
  options?: { supabase?: SupabaseServerClient; updatedAtIso?: string },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const normalizedTaskId = taskId.trim();
  const updatedAtIso = options?.updatedAtIso ?? new Date().toISOString();

  if (!normalizedTaskId) {
    return { errorMessage: "Task cancel request is invalid." };
  }

  // Authenticate before any read or timer write. A caller without a verified
  // identity gets the same opaque response as every other task mutation.
  // Verification stays explicit here: `getVerifiedUserId` still performs the
  // `auth.getUser()` round trip (memoized only within this request).
  const ownerUserId = await getVerifiedUserId({ supabase });
  if (!ownerUserId) {
    return { errorMessage: "Task cancel request is invalid." };
  }

  const { data: task, error: taskError } = await supabase
    .from("tasks")
    .select("id, archived_at, status, updated_at")
    .eq("id", normalizedTaskId)
    .eq("owner_user_id", ownerUserId)
    .maybeSingle();

  if (taskError) {
    return { errorMessage: "Unable to load task right now." };
  }

  if (!task) {
    return { errorMessage: "Task was not found or is no longer available." };
  }

  // Canceling an archived task must not move its archive timestamp, rewrite a
  // completed status, or enqueue another calendar deletion.
  if (task.archived_at) {
    return { errorMessage: "Task is already archived." };
  }

  // `done` only reopens to `todo`; canceling completed work would silently
  // rewrite its completion history when restored.
  if (isTaskCompletedStatus(task.status)) {
    return { errorMessage: "Completed tasks cannot be canceled." };
  }

  const expectedUpdatedAt = String(task.updated_at ?? "").trim();

  const stopResult = await stopActiveTimerSessionsForTask(normalizedTaskId, {
    supabase,
    nowIso: updatedAtIso,
  });
  if (stopResult.errorMessage) {
    return { errorMessage: stopResult.errorMessage };
  }

  let updateQuery = supabase
    .from("tasks")
    .update({
      status: "canceled",
      archived_at: updatedAtIso,
      archived_by: ownerUserId,
      planned_for_date: null,
      focus_rank: null,
      blocked_reason: null,
      updated_at: updatedAtIso,
    })
    .eq("id", normalizedTaskId)
    .eq("owner_user_id", ownerUserId);
  // The timer shutdown is an await boundary: another tab can complete the task
  // after the eligibility read. Pin the write to the version that was checked.
  if (expectedUpdatedAt) {
    updateQuery = updateQuery.eq("updated_at", expectedUpdatedAt);
  }
  const { data: updated, error } = await updateQuery
    .select("id")
    .maybeSingle();

  if (error) {
    return { errorMessage: "Unable to cancel and archive task right now." };
  }

  if (!updated) {
    return {
      errorMessage:
        "This task changed since you opened it. Cancel was not applied. Reload and try again.",
    };
  }

  await enqueueCalendarSyncJob(
    {
      taskId: normalizedTaskId,
      ownerUserId,
      operation: "delete",
    },
    { supabase, nowIso: updatedAtIso },
  );

  return { errorMessage: null };
}
export async function deleteTaskSafely(
  taskId: string,
  options?: { supabase?: SupabaseServerClient },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const normalizedTaskId = taskId.trim();

  if (!normalizedTaskId) {
    return { errorMessage: "Task id is required." };
  }

  const taskResult = await supabase
    .from("tasks")
    .select("id, owner_user_id, calendar_event_id")
    .eq("id", normalizedTaskId)
    .maybeSingle();

  if (taskResult.error) {
    return { errorMessage: "Unable to load task right now." };
  }

  if (!taskResult.data) {
    return { errorMessage: "Task was not found or is no longer available." };
  }

  const activeSessionResult = await supabase
    .from("task_sessions")
    .select("id")
    .eq("task_id", normalizedTaskId)
    .is("ended_at", null)
    .limit(1);

  if (activeSessionResult.error) {
    return { errorMessage: "Unable to validate timer sessions for this task right now." };
  }

  if ((activeSessionResult.data ?? []).length > 0) {
    return { errorMessage: "Stop the active timer on this task before deleting it." };
  }

  const sessionCountResult = await supabase
    .from("task_sessions")
    .select("id", { count: "exact", head: true })
    .eq("task_id", normalizedTaskId);

  if (sessionCountResult.error) {
    return { errorMessage: "Unable to validate task history right now." };
  }

  if ((sessionCountResult.count ?? 0) > 0) {
    return { errorMessage: "Task has tracked timer history and cannot be deleted safely." };
  }

  const calendarEventId = taskResult.data.calendar_event_id;
  const ownerUserId = taskResult.data.owner_user_id;

  const { error: deleteError } = await supabase
    .from("tasks")
    .delete()
    .eq("id", normalizedTaskId);

  if (deleteError) {
    return { errorMessage: "Unable to delete task right now." };
  }

  if (calendarEventId) {
    await enqueueCalendarSyncJob(
      {
        taskId: normalizedTaskId,
        ownerUserId,
        calendarEventId,
        operation: "delete",
      },
      { supabase },
    );
  }

  return { errorMessage: null };
}
