import type { TablesInsert } from "@/lib/supabase/database.types";
import { getTodayLocalIsoDate } from "@/lib/task-due-date";
import { getFirstTaskRecurrenceDateAfter, getNextTaskRecurrenceDateFromAnchor, isTaskRecurrenceRule, normalizeTaskRecurrenceScheduleInput } from "@/lib/task-recurrence";
import { isMissingSupabaseTable } from "@/lib/supabase-error";

import { type SupabaseServerClient, type TaskRecurrenceRecord, chunkTaskIds, getVisibleTaskById, resolveSupabaseClient } from "./task-service-core";

function normalizeTaskRecurrenceRow(row: {
  id: string;
  task_id: string;
  rule: string;
  anchor_date: string;
  timezone: string;
  next_occurrence_date: string;
  last_generated_at: string | null;
  created_at: string;
  updated_at: string;
}): TaskRecurrenceRecord | null {
  if (!isTaskRecurrenceRule(row.rule)) {
    return null;
  }

  return {
    ...row,
    rule: row.rule,
  };
}

function isTaskRecurrencesUnavailable(error: unknown) {
  return isMissingSupabaseTable(
    error as Parameters<typeof isMissingSupabaseTable>[0],
    "public.task_recurrences",
  );
}
export async function getTaskRecurrencesForTasks(
  supabase: SupabaseServerClient,
  taskIds: string[],
) {
  const uniqueTaskIds = [...new Set(taskIds.map((taskId) => taskId.trim()).filter(Boolean))];
  const recurrencesByTaskId: Record<string, TaskRecurrenceRecord[]> = {};

  if (uniqueTaskIds.length === 0) {
    return recurrencesByTaskId;
  }

  for (const chunk of chunkTaskIds(uniqueTaskIds)) {
    const { data, error } = await supabase
      .from("task_recurrences")
      .select(
        "id, task_id, rule, anchor_date, timezone, next_occurrence_date, last_generated_at, created_at, updated_at",
      )
      .in("task_id", chunk);

    if (error) {
      if (isTaskRecurrencesUnavailable(error)) {
        console.warn("task_recurrences unavailable during task recurrence load", {
          taskCount: uniqueTaskIds.length,
          code: error.code,
          message: error.message,
        });
        return recurrencesByTaskId;
      }

      throw new Error(`Failed to load task recurrences: ${error.message}`);
    }

    for (const recurrence of data ?? []) {
      const normalizedRecurrence = normalizeTaskRecurrenceRow(recurrence);
      if (!normalizedRecurrence) {
        continue;
      }
      recurrencesByTaskId[normalizedRecurrence.task_id] ??= [];
      recurrencesByTaskId[normalizedRecurrence.task_id]?.push(normalizedRecurrence);
    }
  }

  return recurrencesByTaskId;
}

export async function setTaskRecurrence(
  input: {
    taskId: string;
    recurrenceRule: unknown;
    recurrenceAnchorDate?: unknown;
    recurrenceTimezone?: unknown;
  },
  options?: {
    supabase?: SupabaseServerClient;
    updatedAtIso?: string;
    fallbackAnchorDate?: string;
    defaultTimezone?: string;
  }
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const taskId = input.taskId.trim();
  const updatedAtIso = options?.updatedAtIso ?? new Date().toISOString();
  const scheduleResult = normalizeTaskRecurrenceScheduleInput({
    rule: input.recurrenceRule,
    anchorDate: input.recurrenceAnchorDate,
    timezone: input.recurrenceTimezone,
    defaultTimezone: options?.defaultTimezone,
    fallbackAnchorDate: options?.fallbackAnchorDate ?? getTodayLocalIsoDate(),
  });

  if (!taskId) {
    return { errorMessage: "Task is required." };
  }

  if (scheduleResult.errorMessage) {
    return { errorMessage: scheduleResult.errorMessage };
  }

  const taskResult = await getVisibleTaskById(supabase, taskId);
  if (taskResult.errorMessage) {
    return { errorMessage: taskResult.errorMessage };
  }

  if (!scheduleResult.schedule) {
    const { error } = await supabase.from("task_recurrences").delete().eq("task_id", taskId);
    return {
      errorMessage: error ? "Unable to clear recurring preset right now." : null,
    };
  }

  const { data: existing, error: existingError } = await supabase
    .from("task_recurrences")
    .select("id")
    .eq("task_id", taskId)
    .maybeSingle();

  if (existingError) {
    return { errorMessage: "Unable to load recurring preset right now." };
  }

  if (existing) {
    const { error } = await supabase
      .from("task_recurrences")
      .update({
        rule: scheduleResult.schedule.rule,
        anchor_date: scheduleResult.schedule.anchorDate,
        timezone: scheduleResult.schedule.timezone,
        next_occurrence_date: scheduleResult.schedule.nextOccurrenceDate,
        last_generated_at: null,
        updated_at: updatedAtIso,
      })
      .eq("task_id", taskId);

    return {
      errorMessage: error ? "Unable to update recurring preset right now." : null,
    };
  }

  const { error } = await supabase.from("task_recurrences").insert({
    task_id: taskId,
    rule: scheduleResult.schedule.rule,
    anchor_date: scheduleResult.schedule.anchorDate,
    timezone: scheduleResult.schedule.timezone,
    next_occurrence_date: scheduleResult.schedule.nextOccurrenceDate,
    last_generated_at: null,
  });

  return {
    errorMessage: error ? "Unable to save recurring preset right now." : null,
  };
}
type RecurringCompletionTaskSnapshot = {
  id: string;
  owner_user_id: string | null;
  project_id: string;
  goal_id: string | null;
  title: string;
  description: string | null;
  priority: string;
  estimate_minutes: number | null;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
};

async function findExistingGeneratedRecurringTask(
  supabase: SupabaseServerClient,
  task: RecurringCompletionTaskSnapshot,
  dueDate: string,
) {
  let query = supabase
    .from("tasks")
    .select("id")
    .eq("project_id", task.project_id)
    .eq("title", task.title)
    .eq("due_date", dueDate)
    .neq("id", task.id)
    .limit(1);

  query = task.goal_id
    ? query.eq("goal_id", task.goal_id)
    : query.is("goal_id", null);

  if (task.owner_user_id) {
    query = query.eq("owner_user_id", task.owner_user_id);
  }

  const { data, error } = await query.maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to verify recurring task generation right now.",
      data: null,
    };
  }

  return {
    errorMessage: null,
    data,
  };
}

export async function generateNextTaskForCompletedRecurrence(
  taskId: string,
  options?: { supabase?: SupabaseServerClient; completedAtIso?: string },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const normalizedTaskId = taskId.trim();
  const completedAtIso = options?.completedAtIso ?? new Date().toISOString();

  if (!normalizedTaskId) {
    return { errorMessage: "Task update request is invalid." };
  }

  const { data: recurrenceRow, error: recurrenceError } = await supabase
    .from("task_recurrences")
    .select(
      "id, task_id, rule, anchor_date, timezone, next_occurrence_date, last_generated_at, created_at, updated_at",
    )
    .eq("task_id", normalizedTaskId)
    .maybeSingle();

  if (recurrenceError) {
    return { errorMessage: "Unable to load recurring preset right now." };
  }

  if (!recurrenceRow) {
    return { errorMessage: null };
  }

  const recurrence = normalizeTaskRecurrenceRow(recurrenceRow);
  if (!recurrence) {
    return { errorMessage: "Recurring preset is not supported." };
  }

  const generationDate = getFirstTaskRecurrenceDateAfter({
    rule: recurrence.rule,
    anchorDate: recurrence.anchor_date,
    nextOccurrenceDate: recurrence.next_occurrence_date,
    completedAtIso,
    timezone: recurrence.timezone,
  });
  if (!generationDate) {
    return { errorMessage: "Recurring next occurrence date is invalid." };
  }

  const nextOccurrenceDate = getNextTaskRecurrenceDateFromAnchor(
    recurrence.rule,
    generationDate,
    recurrence.anchor_date,
  );
  if (!nextOccurrenceDate) {
    return { errorMessage: "Recurring next occurrence date is invalid." };
  }

  const { data: task, error: taskError } = await supabase
    .from("tasks")
    .select(
      "id, owner_user_id, project_id, goal_id, title, description, priority, estimate_minutes, scheduled_start_at, scheduled_end_at",
    )
    .eq("id", normalizedTaskId)
    .maybeSingle();

  if (taskError) {
    return { errorMessage: "Unable to load task right now." };
  }

  if (!task) {
    return { errorMessage: "Task was not found or is no longer available." };
  }

  const existingResult = await findExistingGeneratedRecurringTask(
    supabase,
    task,
    generationDate,
  );
  if (existingResult.errorMessage) {
    return { errorMessage: existingResult.errorMessage };
  }

  if (existingResult.data) {
    const { error } = await supabase
      .from("task_recurrences")
      .update({
        last_generated_at: completedAtIso,
        next_occurrence_date: nextOccurrenceDate,
        updated_at: completedAtIso,
      })
      .eq("id", recurrence.id);

    return {
      errorMessage: error ? "Unable to update recurring preset right now." : null,
    };
  }

  const { data: claimedRecurrence, error: claimError } = await supabase
    .from("task_recurrences")
    .update({
      last_generated_at: completedAtIso,
      next_occurrence_date: nextOccurrenceDate,
      updated_at: completedAtIso,
    })
    .eq("id", recurrence.id)
    .is("last_generated_at", null)
    .select("id")
    .maybeSingle();

  if (claimError) {
    return { errorMessage: "Unable to update recurring preset right now." };
  }

  if (!claimedRecurrence) {
    return { errorMessage: null };
  }

  const { data: createdTask, error: createError } = await supabase
    .from("tasks")
    .insert({
      owner_user_id: task.owner_user_id,
      project_id: task.project_id,
      goal_id: task.goal_id,
      title: task.title,
      description: task.description,
      blocked_reason: null,
      status: "todo",
      priority: task.priority,
      due_date: generationDate,
      planned_for_date: null,
      estimate_minutes: task.estimate_minutes,
      scheduled_start_at: null,
      scheduled_end_at: null,
      focus_rank: null,
      completed_at: null,
      archived_at: null,
      archived_by: null,
      updated_at: completedAtIso,
    } satisfies TablesInsert<"tasks">)
    .select("id")
    .maybeSingle();

  if (createError || !createdTask) {
    return { errorMessage: "Unable to create next recurring task right now." };
  }

  const { error: createRecurrenceError } = await supabase.from("task_recurrences").insert({
    owner_user_id: task.owner_user_id,
    task_id: createdTask.id,
    rule: recurrence.rule,
    anchor_date: recurrence.anchor_date,
    timezone: recurrence.timezone,
    next_occurrence_date: nextOccurrenceDate,
    last_generated_at: null,
    updated_at: completedAtIso,
  });

  if (createRecurrenceError) {
    return { errorMessage: "Unable to link next recurring task right now." };
  }

  return { errorMessage: null };
}
