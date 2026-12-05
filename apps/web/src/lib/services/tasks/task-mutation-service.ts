import { TASK_TITLE_MAX, TASK_TITLE_LENGTH_ERROR } from "@/lib/task-domain";
import type { TablesInsert, TablesUpdate } from "@/lib/supabase/database.types";
import { getTodayLocalIsoDate, normalizeTaskDueDateInput, normalizeTaskStartDateInput, normalizeTaskPlannedDateInput } from "@/lib/task-due-date";
import { getLocalWallTimeParts } from "@/lib/task-calendar";
import { normalizeTaskRecurrenceScheduleInput } from "@/lib/task-recurrence";
import { isTaskCanceledStatus, isTaskCompletedStatus } from "@/lib/task-domain";
import type { ManualWorkedTimePayload } from "@/lib/manual-worked-time";
import { DEFAULT_CALENDAR_REMINDER_MINUTES } from "@/lib/services/calendar-settings-service";
import { enqueueCalendarSyncJob } from "@/lib/services/calendar-sync-service";
import { buildTaskFieldPatchInput, isTaskFieldPatchField, type TaskFieldPatchCurrent } from "@ega/application/tasks/field-patch";
import { getTaskInsertScopeError } from "@ega/application/tasks/scope";
import { buildRescheduledWallWindow } from "@ega/application/tasks/schedule-window";
import { normalizeTaskBlockedReasonInput, validateTaskInlineUpdateInput, type ValidatedTaskInlineUpdateInput } from "@ega/application/tasks/write-policy";
import { stopActiveTimerSessionsForTask } from "@/lib/services/timer-service";
import { isMissingTasksCompletedAtColumn } from "@/lib/supabase-error";

import { generateNextTaskForCompletedRecurrence, setTaskRecurrence } from "./task-recurrence-service";
import { type CreateTasksOptions, type SupabaseServerClient, enqueueCreatedTasksForCalendarSync, getAuthenticatedUserId, getVisibleTaskScope, isTasksBlockedReasonMissing, resolveSupabaseClient } from "./task-service-core";

export async function createTasks(
  taskRows: TablesInsert<"tasks">[],
  options?: CreateTasksOptions,
) {
  const supabase = await resolveSupabaseClient(options?.supabase);

  if (taskRows.length === 0) {
    return { errorMessage: "No tasks were provided." };
  }

  const taskScope = await getVisibleTaskScope(supabase);

  if (taskScope.errorMessage !== null) {
    return { errorMessage: taskScope.errorMessage };
  }

  for (const row of taskRows) {
    if (row.title.length > TASK_TITLE_MAX) return { errorMessage: TASK_TITLE_LENGTH_ERROR };
    const statusValue = String(row.status ?? "todo").trim();
    const blockedReason = normalizeTaskBlockedReasonInput(row.blocked_reason);

    if (statusValue === "blocked" && !blockedReason) {
      return { errorMessage: "Blocked reason is required when status is Blocked." };
    }

    row.blocked_reason = statusValue === "blocked" ? blockedReason : null;
    if (statusValue === "done" && !row.completed_at) {
      row.completed_at = new Date().toISOString();
    }
    const scopeError = getTaskInsertScopeError(row, taskScope.scope);
    if (scopeError) {
      return { errorMessage: scopeError };
    }
  }

  let { data, error } = await supabase.from("tasks").insert(taskRows).select("id");

  if (error && isTasksBlockedReasonMissing(error)) {
    const fallbackRows = taskRows.map((row) => {
      const nextRow = { ...row };
      delete (nextRow as { blocked_reason?: unknown }).blocked_reason;
      return nextRow;
    });
    const fallbackResult = await supabase.from("tasks").insert(fallbackRows).select("id");
    data = fallbackResult.data;
    error = fallbackResult.error;
  }

  if (error) {
    if (error.code === "22001") return { errorMessage: TASK_TITLE_LENGTH_ERROR };
    console.error("Task insert failed", { code: error.code });
    return { errorMessage: "Unable to create task right now." };
  }

  const createdTaskIds = (data ?? []).map((row) => row.id);
  const calendarSyncErrors = await enqueueCreatedTasksForCalendarSync(
    supabase,
    taskRows,
    createdTaskIds,
  );

  return {
    errorMessage: null,
    createdTaskIds,
    ...(calendarSyncErrors.length > 0 ? { calendarSyncErrors } : {}),
  };
}

export async function createTaskWithOptionalWorkedTime(
  input: {
    task: TablesInsert<"tasks">;
    workedTime?: ManualWorkedTimePayload | null;
    recurrenceRule?: unknown;
    recurrenceAnchorDate?: unknown;
    recurrenceTimezone?: unknown;
  },
  options?: CreateTasksOptions,
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const fallbackAnchorDate = input.task.due_date ?? options?.fallbackAnchorDate ?? getTodayLocalIsoDate();
  const recurrenceResult =
    input.recurrenceRule === undefined
      ? { errorMessage: null, schedule: undefined }
      : normalizeTaskRecurrenceScheduleInput({
          rule: input.recurrenceRule,
          anchorDate: input.recurrenceAnchorDate,
          timezone: input.recurrenceTimezone,
          defaultTimezone: options?.recurrenceDefaultTimezone,
          fallbackAnchorDate,
        });

  if (recurrenceResult.errorMessage) {
    return {
      errorMessage: recurrenceResult.errorMessage,
      createdTaskId: null,
      workedTimeLogged: false,
    };
  }

  const createResult = await createTasks([input.task], {
    supabase,
    calendarClient: options?.calendarClient,
  });

  if (createResult.errorMessage !== null) {
    return {
      errorMessage: createResult.errorMessage,
      createdTaskId: null,
      workedTimeLogged: false,
    };
  }

  const createdTaskId = createResult.createdTaskIds?.[0] ?? null;
  const calendarSyncErrors =
    "calendarSyncErrors" in createResult ? createResult.calendarSyncErrors : undefined;
  if (createdTaskId && recurrenceResult.schedule) {
    const setRecurrenceResult = await setTaskRecurrence(
      {
        taskId: createdTaskId,
        recurrenceRule: recurrenceResult.schedule.rule,
        recurrenceAnchorDate: recurrenceResult.schedule.anchorDate,
        recurrenceTimezone: recurrenceResult.schedule.timezone,
      },
      { supabase, fallbackAnchorDate },
    );

    if (setRecurrenceResult.errorMessage) {
      return {
        errorMessage: setRecurrenceResult.errorMessage,
        createdTaskId,
        workedTimeLogged: false,
      };
    }
  }

  if (!input.workedTime) {
    return {
      errorMessage: null,
      createdTaskId,
      workedTimeLogged: false,
      ...(calendarSyncErrors?.length ? { calendarSyncErrors } : {}),
    };
  }

  if (!createdTaskId) {
    return {
      errorMessage: "Task created, but worked time could not be logged.",
      createdTaskId: null,
      workedTimeLogged: false,
    };
  }

  const { error } = await supabase.from("task_sessions").insert({
    task_id: createdTaskId,
    started_at: input.workedTime.started_at,
    ended_at: input.workedTime.ended_at,
    duration_seconds: input.workedTime.duration_seconds,
  });

  if (error) {
    return {
      errorMessage: "Task created, but worked time could not be logged.",
      createdTaskId,
      workedTimeLogged: false,
    };
  }

  return {
    errorMessage: null,
    createdTaskId,
    workedTimeLogged: true,
    ...(calendarSyncErrors?.length ? { calendarSyncErrors } : {}),
  };
}
export async function updateTaskInline(
  input: ValidatedTaskInlineUpdateInput,
  options?: {
    supabase?: SupabaseServerClient;
    updatedAtIso?: string;
    /**
     * Optimistic-concurrency precondition: the row must still carry this
     * `updated_at` or the write is rejected. Used by single-field patches so a
     * second editor cannot silently write back the values it read earlier.
     */
    expectedUpdatedAt?: string;
    /**
     * Board position for a card move (EGA-785). `null` explicitly means "append
     * to the end of the column"; the database trigger assigns the append key.
     * Provided together with `status` so status + order commit in one row write.
     */
    boardRank?: string | null;
    /**
     * Canonical account local date (YYYY-MM-DD) from the owner's Time Context.
     * Used as the recurrence anchor fallback instead of the runtime-local date
     * so web writes agree with the Hono transport near account midnight.
     */
    fallbackAnchorDate?: string;
  },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  if (input.title !== undefined && input.title.length > TASK_TITLE_MAX) {
    return { errorMessage: TASK_TITLE_LENGTH_ERROR };
  }
  const updatedAtIso = options?.updatedAtIso ?? new Date().toISOString();

  let { data: currentTask, error: currentTaskError } = await supabase
    .from("tasks")
    .select("id, owner_user_id, project_id, goal_id, status, start_date, due_date, completed_at, archived_at, updated_at")
    .eq("id", input.taskId)
    .maybeSingle();
  let completedAtUnavailable = false;

  if (currentTaskError && isMissingTasksCompletedAtColumn(currentTaskError)) {
    const fallbackResult = await supabase
      .from("tasks")
      .select("id, owner_user_id, project_id, goal_id, status, start_date, due_date, archived_at, updated_at")
      .eq("id", input.taskId)
      .maybeSingle();

    currentTask = fallbackResult.data
      ? { ...fallbackResult.data, completed_at: null }
      : null;
    currentTaskError = fallbackResult.error;
    completedAtUnavailable = true;
  }

  if (currentTaskError) {
    return { errorMessage: "Unable to load task right now." };
  }

  if (!currentTask) {
    return { errorMessage: "Task was not found or is no longer available." };
  }

  // Canceled is a lifecycle outcome, not an ordinary status transition. A
  // metadata edit may preserve it, but no generic write may enter it from
  // another status; that path must archive and clear planning atomically.
  if (
    input.status === "canceled" &&
    !isTaskCanceledStatus(currentTask.status)
  ) {
    return {
      errorMessage: "Canceled status requires the cancel-and-archive operation.",
    };
  }

  const effectiveStartDate =
    input.startDate !== undefined ? input.startDate : currentTask.start_date ?? null;
  const effectiveDueDate =
    input.dueDate !== undefined ? input.dueDate : currentTask.due_date ?? null;
  if (effectiveStartDate && effectiveDueDate && effectiveDueDate < effectiveStartDate) {
    return { errorMessage: "Due date cannot be before the start date." };
  }

  if (input.projectId !== undefined || input.goalId !== undefined) {
    const scopeResult = await getVisibleTaskScope(supabase);
    if (scopeResult.errorMessage !== null) {
      return { errorMessage: scopeResult.errorMessage };
    }

    const effectiveProjectId = input.projectId ?? currentTask.project_id;
    const effectiveGoalId =
      input.goalId !== undefined ? input.goalId : currentTask.goal_id;

    if (!scopeResult.scope.projectIds.has(effectiveProjectId)) {
      return { errorMessage: "Selected project is unavailable." };
    }

    if (effectiveGoalId) {
      const goal = scopeResult.scope.goalsById.get(effectiveGoalId);
      if (!goal) {
        return { errorMessage: "Selected goal is unavailable." };
      }
      if (goal.project_id !== effectiveProjectId) {
        return { errorMessage: "Selected goal does not belong to the chosen project." };
      }
    }
  }

  if (input.status === "done" && !isTaskCompletedStatus(currentTask.status)) {
    const stopResult = await stopActiveTimerSessionsForTask(input.taskId, {
      supabase,
      nowIso: updatedAtIso,
    });

    if (stopResult.errorMessage) {
      return { errorMessage: stopResult.errorMessage };
    }
  }

  const updatePayload: TablesUpdate<"tasks"> = {
    status: input.status,
    priority: input.priority,
    due_date: input.dueDate,
    estimate_minutes: input.estimateMinutes,
    blocked_reason: input.blockedReason,
    updated_at: updatedAtIso,
  };

  if (input.startDate !== undefined) {
    updatePayload.start_date = input.startDate;
  }

  if (input.plannedForDate !== undefined) {
    updatePayload.planned_for_date = input.plannedForDate;
  }

  if (input.title !== undefined) {
    updatePayload.title = input.title;
  }

  if (input.projectId !== undefined) {
    updatePayload.project_id = input.projectId;
  }

  if (input.goalId !== undefined) {
    updatePayload.goal_id = input.goalId;
  }

  if (input.description !== undefined) {
    updatePayload.description = input.description;
  }

  if (options?.boardRank !== undefined) {
    // Status and order are one row update, so a cross-column move cannot commit
    // a new status with a stale position (or vice versa).
    updatePayload.board_rank = options.boardRank;
  }

  if (input.scheduledStartAt !== undefined) {
    updatePayload.scheduled_start_at = input.scheduledStartAt;
    updatePayload.scheduled_end_at = input.scheduledEndAt ?? null;
  }

  if (input.calendarSyncEnabled !== undefined) {
    updatePayload.calendar_sync_enabled = input.calendarSyncEnabled;
    updatePayload.calendar_reminder_minutes =
      input.calendarReminderMinutes ?? DEFAULT_CALENDAR_REMINDER_MINUTES;
  }

  if (!completedAtUnavailable) {
    updatePayload.completed_at =
      input.status === "done"
        ? isTaskCompletedStatus(currentTask.status) && currentTask.completed_at
          ? currentTask.completed_at
          : updatedAtIso
        : null;
  }

  const expectedUpdatedAt = options?.expectedUpdatedAt;
  const guard = <T extends { eq: (column: string, value: string) => T }>(query: T): T =>
    expectedUpdatedAt ? query.eq("updated_at", expectedUpdatedAt) : query;

  let { data: updatedTask, error } = await guard(
    supabase.from("tasks").update(updatePayload).eq("id", input.taskId),
  )
    .select("id")
    .maybeSingle();

  if (error && isTasksBlockedReasonMissing(error)) {
    const fallbackPayload = { ...updatePayload };
    delete fallbackPayload.blocked_reason;
    const fallbackResult = await guard(
      supabase.from("tasks").update(fallbackPayload).eq("id", input.taskId),
    )
      .select("id")
      .maybeSingle();
    updatedTask = fallbackResult.data;
    error = fallbackResult.error;
  }

  if (error && isMissingTasksCompletedAtColumn(error)) {
    const fallbackPayload = { ...updatePayload };
    delete fallbackPayload.completed_at;
    const fallbackResult = await guard(
      supabase.from("tasks").update(fallbackPayload).eq("id", input.taskId),
    )
      .select("id")
      .maybeSingle();
    updatedTask = fallbackResult.data;
    error = fallbackResult.error;
  }

  if (error) {
    return { errorMessage: "Unable to update task right now." };
  }

  if (!updatedTask) {
    return {
      errorMessage: expectedUpdatedAt
        ? "This task changed since you opened it. Reload and try again."
        : "Task was not found or is no longer available.",
    };
  }

  if (input.recurrenceRule !== undefined) {
    const recurrenceResult = await setTaskRecurrence(
      {
        taskId: input.taskId,
        recurrenceRule: input.recurrenceRule,
        recurrenceAnchorDate: input.recurrenceAnchorDate,
        recurrenceTimezone: input.recurrenceTimezone,
      },
      {
        supabase,
        updatedAtIso,
        fallbackAnchorDate: input.dueDate ?? options?.fallbackAnchorDate ?? getTodayLocalIsoDate(),
      },
    );

    if (recurrenceResult.errorMessage) {
      return { errorMessage: recurrenceResult.errorMessage };
    }
  }

  if (input.status === "done") {
    const recurrenceGenerationResult = await generateNextTaskForCompletedRecurrence(
      input.taskId,
      {
        supabase,
        completedAtIso: updatePayload.completed_at ?? updatedAtIso,
      },
    );

    if (recurrenceGenerationResult.errorMessage) {
      return { errorMessage: recurrenceGenerationResult.errorMessage };
    }
  }

  const shouldEnqueueCalendarSync =
    input.scheduledStartAt !== undefined ||
    input.calendarSyncEnabled !== undefined ||
    input.title !== undefined ||
    input.description !== undefined;

  if (shouldEnqueueCalendarSync) {
    await enqueueCalendarSyncJob(
      {
        taskId: input.taskId,
        ownerUserId: currentTask.owner_user_id,
        operation: "upsert",
      },
      { supabase, nowIso: updatedAtIso },
    );
  }

  return { errorMessage: null };
}
/**
 * Move/resize a planned task bar: both date-only endpoints in one versioned
 * write.
 *
 * Timeline drag/resize and the non-drag date editor share this function, so
 * they enforce the same date-only validation, `due >= start`, owner scope and
 * optimistic version check. Routing through `updateTaskInline` also preserves
 * the existing calendar-signal policy and unrelated task fields.
 */
export async function updateTaskTimelineSchedule(
  input: {
    taskId: string;
    startDate: unknown;
    dueDate: unknown;
    expectedUpdatedAt?: string;
  },
  options?: { supabase?: SupabaseServerClient; accountTimezone?: string },
): Promise<{ errorMessage: string | null }> {
  const taskId = input.taskId.trim();
  if (!taskId) return { errorMessage: "Task schedule update request is invalid." };

  const startDateResult = normalizeTaskStartDateInput(input.startDate);
  const dueDateResult = normalizeTaskDueDateInput(input.dueDate);
  if (startDateResult.error) return { errorMessage: startDateResult.error };
  if (dueDateResult.error) return { errorMessage: dueDateResult.error };
  if (startDateResult.value && dueDateResult.value && dueDateResult.value < startDateResult.value) {
    return { errorMessage: "Due date cannot be before the start date." };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);
  const userId = await getAuthenticatedUserId(supabase);
  if (!userId) return { errorMessage: "Task was not found or is no longer available." };

  const { data: current, error: loadError } = await supabase
    .from("tasks")
    .select("status, priority, start_date, due_date, estimate_minutes, blocked_reason, archived_at, updated_at")
    .eq("id", taskId)
    .eq("owner_user_id", userId)
    .maybeSingle();
  if (loadError) return { errorMessage: "Unable to load task right now." };
  if (!current) return { errorMessage: "Task was not found or is no longer available." };
  if (current.archived_at) return { errorMessage: "Restore this task before changing its dates." };

  const expectedUpdatedAt = String(input.expectedUpdatedAt ?? "").trim() || current.updated_at;
  if (expectedUpdatedAt !== current.updated_at) {
    return { errorMessage: "This task changed since you opened it. Reload and try again." };
  }

  const validation = validateTaskInlineUpdateInput({
    taskId,
    status: String(current.status),
    priority: String(current.priority),
    startDate: startDateResult.value,
    dueDate: dueDateResult.value,
    estimateMinutes: current.estimate_minutes,
    blockedReason: current.blocked_reason,
    accountTimezone: options?.accountTimezone,
  });
  if (validation.errorMessage || !validation.data) {
    return { errorMessage: validation.errorMessage ?? "Task schedule update is invalid." };
  }

  return updateTaskInline(validation.data, {
    supabase,
    expectedUpdatedAt: current.updated_at,
  });
}

export type TaskFieldPatchResult = {
  errorMessage: string | null;
  savedValue?: string;
  updatedAt?: string;
};

/**
 * Apply one whitelisted field change to a task the caller owns.
 *
 * The current row is read server-side and merged into the validated input, so a
 * single-field patch can never write back a stale value the browser happened to
 * hold. Unknown ids, another owner's ids and a missing session all return the
 * same message.
 *
 * When the caller supplies `expectedUpdatedAt` (the revision it rendered), a
 * changed row is rejected before any write. The write itself is always guarded
 * by the revision read here.
 */
export async function updateTaskFieldForOwner(
  input: {
    taskId: string;
    field: string;
    value: string;
    expectedUpdatedAt?: string;
  },
  options?: {
    supabase?: SupabaseServerClient;
    accountTimezone?: string;
    fallbackAnchorDate?: string;
    /**
     * Revision the calendar rendered. A newer edit rejects the write instead
     * of silently overwriting it.
     */
    expectedUpdatedAt?: string;
  },
): Promise<TaskFieldPatchResult> {
  const taskId = input.taskId.trim();
  if (!taskId) return { errorMessage: "Task update request is invalid." };
  if (!isTaskFieldPatchField(input.field)) {
    return { errorMessage: "Unsupported task field update." };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);
  const userId = await getAuthenticatedUserId(supabase);
  if (!userId) return { errorMessage: "Task was not found or is no longer available." };

  const { data: current, error: loadError } = await supabase
    .from("tasks")
    .select(
      "title, description, status, priority, project_id, start_date, due_date, planned_for_date, scheduled_start_at, scheduled_end_at, calendar_sync_enabled, estimate_minutes, blocked_reason, updated_at",
    )
    .eq("id", taskId)
    .eq("owner_user_id", userId)
    .maybeSingle();

  if (loadError) return { errorMessage: "Unable to load task right now." };
  if (!current) {
    return { errorMessage: "Task was not found or is no longer available." };
  }

  const currentUpdatedAt = String((current as { updated_at?: string }).updated_at ?? "");
  const expectedUpdatedAt = String(input.expectedUpdatedAt ?? "").trim();
  if (expectedUpdatedAt) {
    const expectedTime = Date.parse(expectedUpdatedAt);
    const currentTime = Date.parse(currentUpdatedAt);
    const matches =
      Number.isFinite(expectedTime) && Number.isFinite(currentTime)
        ? expectedTime === currentTime
        : expectedUpdatedAt === currentUpdatedAt;
    if (!matches) {
      return {
        errorMessage: "This task changed since you opened it. Reload and try again.",
      };
    }
  }

  const built = buildTaskFieldPatchInput(
    taskId,
    current as TaskFieldPatchCurrent,
    input.field,
    input.value,
  );
  if (!("input" in built)) return { errorMessage: built.errorMessage };

  const validation = validateTaskInlineUpdateInput({
    ...built.input,
    accountTimezone: options?.accountTimezone,
  });
  if (validation.errorMessage || !validation.data) {
    return { errorMessage: validation.errorMessage ?? "Task update request is invalid." };
  }

  const updatedAtIso = new Date().toISOString();
  const result = await updateTaskInline(validation.data, {
    supabase,
    updatedAtIso,
    fallbackAnchorDate: options?.fallbackAnchorDate,
    expectedUpdatedAt: currentUpdatedAt,
  });

  if (result.errorMessage) return { errorMessage: result.errorMessage };

  // A due/planned move changes only the selected date field, but an already
  // scheduled task with calendar sync enabled must still re-push its event so
  // external calendar copies agree with the task surface.
  if (input.field === "dueDate" || input.field === "plannedDate") {
    const scheduledStartAt = (current as { scheduled_start_at?: string | null }).scheduled_start_at;
    const scheduledEndAt = (current as { scheduled_end_at?: string | null }).scheduled_end_at;
    const calendarSyncEnabled = Boolean(
      (current as { calendar_sync_enabled?: boolean | null }).calendar_sync_enabled,
    );
    if (calendarSyncEnabled && scheduledStartAt && scheduledEndAt) {
      await enqueueCalendarSyncJob(
        { taskId, ownerUserId: userId, operation: "upsert" },
        { supabase },
      );
    }
  }

  return {
    errorMessage: null,
    savedValue: input.value,
    updatedAt: updatedAtIso,
  };
}
// ---------------------------------------------------------------------------
// Calendar rescheduling
// ---------------------------------------------------------------------------

export type TaskCalendarDateMoveField = "due" | "planned";

export type TaskCalendarRescheduleResult = {
  errorMessage: string | null;
  /** False for an idempotent duplicate submit that matched the stored value. */
  changed: boolean;
};

const TASK_CALENDAR_MOVE_SELECT =
  "id, title, description, status, priority, due_date, planned_for_date, scheduled_start_at, scheduled_end_at, calendar_sync_enabled, estimate_minutes, blocked_reason, updated_at";

type CalendarMoveTaskRow = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  due_date: string | null;
  planned_for_date: string | null;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  calendar_sync_enabled: boolean;
  estimate_minutes: number | null;
  blocked_reason: string | null;
  updated_at: string;
};

async function loadCalendarMoveTask(
  supabase: SupabaseServerClient,
  userId: string,
  taskId: string,
): Promise<{ task: CalendarMoveTaskRow | null; errorMessage: string | null }> {
  const { data, error } = await supabase
    .from("tasks")
    .select(TASK_CALENDAR_MOVE_SELECT)
    .eq("id", taskId)
    .eq("owner_user_id", userId)
    .maybeSingle();

  if (error) return { task: null, errorMessage: "Unable to load task right now." };
  if (!data) {
    return { task: null, errorMessage: "Task was not found or is no longer available." };
  }
  return { task: data as CalendarMoveTaskRow, errorMessage: null };
}

/**
 * Move a task between calendar days by changing only the selected date field.
 *
 * The current row is read server-side, so the action never trusts a client
 * snapshot for unrelated fields. A duplicate submit that already matches the
 * stored date is a successful no-op; a stale render is rejected.
 */
export async function rescheduleTaskDateForOwner(
  input: {
    taskId: string;
    field: TaskCalendarDateMoveField;
    date: string;
    expectedUpdatedAt?: string;
  },
  options?: {
    supabase?: SupabaseServerClient;
    accountTimezone?: string;
    fallbackAnchorDate?: string;
  },
): Promise<TaskCalendarRescheduleResult> {
  const taskId = input.taskId.trim();
  if (!taskId) {
    return { errorMessage: "Task update request is invalid.", changed: false };
  }
  if (input.field !== "due" && input.field !== "planned") {
    return { errorMessage: "Unsupported calendar date field.", changed: false };
  }

  const normalizedDate =
    input.field === "planned"
      ? normalizeTaskPlannedDateInput(input.date)
      : normalizeTaskDueDateInput(input.date);
  if (normalizedDate.error || !normalizedDate.value) {
    return {
      errorMessage: normalizedDate.error ?? "Choose a valid day to move this task.",
      changed: false,
    };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);
  const userId = await getAuthenticatedUserId(supabase);
  if (!userId) {
    return { errorMessage: "Task was not found or is no longer available.", changed: false };
  }

  const loaded = await loadCalendarMoveTask(supabase, userId, taskId);
  if (!loaded.task) {
    return { errorMessage: loaded.errorMessage, changed: false };
  }

  const currentValue =
    input.field === "planned" ? loaded.task.planned_for_date : loaded.task.due_date;
  if (currentValue === normalizedDate.value) {
    return { errorMessage: null, changed: false };
  }

  if (input.expectedUpdatedAt && input.expectedUpdatedAt !== loaded.task.updated_at) {
    return {
      errorMessage: "This task changed since you opened it. Reload and try again.",
      changed: false,
    };
  }

  const result = await updateTaskFieldForOwner(
    {
      taskId,
      field: input.field === "planned" ? "plannedDate" : "dueDate",
      value: normalizedDate.value,
      expectedUpdatedAt: input.expectedUpdatedAt ?? loaded.task.updated_at,
    },
    {
      supabase,
      accountTimezone: options?.accountTimezone,
      fallbackAnchorDate: options?.fallbackAnchorDate,
    },
  );

  return { errorMessage: result.errorMessage, changed: result.errorMessage === null };
}

/**
 * Move a scheduled block to another local day (and optionally start time),
 * preserving its wall-clock duration. Validation and the write go through the
 * canonical schedule input, so DST gaps, owner timezone and calendar resync
 * behave exactly like the task editor.
 */
export async function rescheduleTaskScheduledWindowForOwner(
  input: {
    taskId: string;
    date: string;
    time?: string | null;
    expectedUpdatedAt?: string;
  },
  options?: {
    supabase?: SupabaseServerClient;
    accountTimezone?: string;
    fallbackAnchorDate?: string;
  },
): Promise<TaskCalendarRescheduleResult> {
  const taskId = input.taskId.trim();
  if (!taskId) {
    return { errorMessage: "Task update request is invalid.", changed: false };
  }

  const timezone = options?.accountTimezone?.trim();
  if (!timezone) {
    return {
      errorMessage: "Unable to load the account timezone right now.",
      changed: false,
    };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);
  const userId = await getAuthenticatedUserId(supabase);
  if (!userId) {
    return { errorMessage: "Task was not found or is no longer available.", changed: false };
  }

  const loaded = await loadCalendarMoveTask(supabase, userId, taskId);
  if (!loaded.task) {
    return { errorMessage: loaded.errorMessage, changed: false };
  }

  if (!loaded.task.scheduled_start_at || !loaded.task.scheduled_end_at) {
    return { errorMessage: "This task has no scheduled block to move.", changed: false };
  }

  const wallWindow = buildRescheduledWallWindow({
    currentStartIso: loaded.task.scheduled_start_at,
    currentEndIso: loaded.task.scheduled_end_at,
    timezone,
    targetDate: input.date,
    targetTime: input.time,
  });
  if (!("startLocal" in wallWindow)) {
    return { errorMessage: wallWindow.errorMessage, changed: false };
  }

  const currentStart = getLocalWallTimeParts(loaded.task.scheduled_start_at, timezone);
  if (
    currentStart &&
    currentStart.date === input.date &&
    wallWindow.startLocal === `${currentStart.date}T${currentStart.time}`
  ) {
    return { errorMessage: null, changed: false };
  }

  if (input.expectedUpdatedAt && input.expectedUpdatedAt !== loaded.task.updated_at) {
    return {
      errorMessage: "This task changed since you opened it. Reload and try again.",
      changed: false,
    };
  }

  const validation = validateTaskInlineUpdateInput({
    taskId,
    status: loaded.task.status,
    priority: loaded.task.priority,
    dueDate: loaded.task.due_date ?? "",
    plannedForDate: loaded.task.planned_for_date,
    estimateMinutes: loaded.task.estimate_minutes,
    blockedReason: loaded.task.blocked_reason,
    scheduledStartAt: wallWindow.startLocal,
    scheduledEndAt: wallWindow.endLocal,
    accountTimezone: timezone,
    fallbackAnchorDate: options?.fallbackAnchorDate,
  });
  if (validation.errorMessage || !validation.data) {
    return {
      errorMessage: validation.errorMessage ?? "Scheduled block is invalid.",
      changed: false,
    };
  }

  const result = await updateTaskInline(validation.data, {
    supabase,
    expectedUpdatedAt: input.expectedUpdatedAt ?? loaded.task.updated_at,
    fallbackAnchorDate: options?.fallbackAnchorDate,
  });

  return { errorMessage: result.errorMessage, changed: result.errorMessage === null };
}
