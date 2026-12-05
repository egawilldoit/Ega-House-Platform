import { normalizeTaskReminderCancelInput, normalizeTaskReminderCreateInput, isTaskReminderChannel, isTaskReminderStatus } from "@ega/application/tasks/reminder-input";

import { type SupabaseServerClient, type TaskReminderRecord, chunkTaskIds, getVisibleTaskById, resolveSupabaseClient } from "./task-service-core";

function normalizeTaskReminderRow(row: {
  id: string;
  task_id: string;
  remind_at: string;
  channel: string;
  status: string;
  sent_at: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}): TaskReminderRecord {
  return {
    ...row,
    channel: isTaskReminderChannel(row.channel) ? row.channel : "email",
    status: isTaskReminderStatus(row.status) ? row.status : "failed",
  };
}
export async function getTaskRemindersForTasks(
  supabase: SupabaseServerClient,
  taskIds: string[],
) {
  const uniqueTaskIds = [...new Set(taskIds.map((taskId) => taskId.trim()).filter(Boolean))];
  const remindersByTaskId: Record<string, TaskReminderRecord[]> = {};

  if (uniqueTaskIds.length === 0) {
    return remindersByTaskId;
  }

  for (const chunk of chunkTaskIds(uniqueTaskIds)) {
    const { data, error } = await supabase
      .from("task_reminders")
      .select(
        "id, task_id, remind_at, channel, status, sent_at, failure_reason, created_at, updated_at",
      )
      .in("task_id", chunk)
      .order("remind_at", { ascending: false });

    if (error) {
      throw new Error(`Failed to load task reminders: ${error.message}`);
    }

    for (const reminder of data ?? []) {
      const normalizedReminder = normalizeTaskReminderRow(reminder);
      remindersByTaskId[normalizedReminder.task_id] ??= [];
      remindersByTaskId[normalizedReminder.task_id]?.push(normalizedReminder);
    }
  }

  return remindersByTaskId;
}
export async function createTaskEmailReminder(
  input: {
    taskId: string;
    remindAt: unknown;
    channel?: unknown;
    status?: unknown;
    timezone?: string;
  },
  options?: { supabase?: SupabaseServerClient; now?: Date },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const validationResult = normalizeTaskReminderCreateInput({
    ...input,
    now: options?.now,
  });

  if (validationResult.errorMessage || !validationResult.data) {
    return {
      errorMessage: validationResult.errorMessage ?? "Reminder request is invalid.",
      data: null,
    };
  }

  const taskResult = await getVisibleTaskById(supabase, validationResult.data.taskId);
  if (taskResult.errorMessage) {
    return {
      errorMessage: taskResult.errorMessage,
      data: null,
    };
  }

  const { data, error } = await supabase
    .from("task_reminders")
    .insert({
      task_id: validationResult.data.taskId,
      remind_at: validationResult.data.remindAtIso,
      channel: validationResult.data.channel,
      status: validationResult.data.status,
    })
    .select(
      "id, task_id, remind_at, channel, status, sent_at, failure_reason, created_at, updated_at",
    )
    .maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to create reminder right now.",
      data: null,
    };
  }

  if (!data) {
    return {
      errorMessage: "Reminder could not be created.",
      data: null,
    };
  }

  return {
    errorMessage: null,
    data: normalizeTaskReminderRow(data),
  };
}

export async function updateTaskEmailReminder(
  input: {
    taskId: string;
    reminderId: string;
    remindAt: unknown;
    channel?: unknown;
    status?: unknown;
    timezone?: string;
  },
  options?: { supabase?: SupabaseServerClient; now?: Date; updatedAtIso?: string },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const reminderId = input.reminderId.trim();
  const validationResult = normalizeTaskReminderCreateInput({
    taskId: input.taskId,
    remindAt: input.remindAt,
    channel: input.channel,
    status: input.status,
    timezone: input.timezone,
    now: options?.now,
  });

  if (!reminderId) {
    return {
      errorMessage: "Reminder update request is invalid.",
      data: null,
    };
  }

  if (validationResult.errorMessage || !validationResult.data) {
    return {
      errorMessage: validationResult.errorMessage ?? "Reminder update request is invalid.",
      data: null,
    };
  }

  const taskResult = await getVisibleTaskById(supabase, validationResult.data.taskId);
  if (taskResult.errorMessage) {
    return {
      errorMessage: taskResult.errorMessage,
      data: null,
    };
  }

  const updatedAtIso = options?.updatedAtIso ?? new Date().toISOString();
  const { data, error } = await supabase
    .from("task_reminders")
    .update({
      remind_at: validationResult.data.remindAtIso,
      channel: validationResult.data.channel,
      status: "pending",
      updated_at: updatedAtIso,
    })
    .eq("id", reminderId)
    .eq("task_id", validationResult.data.taskId)
    .eq("status", "pending")
    .select(
      "id, task_id, remind_at, channel, status, sent_at, failure_reason, created_at, updated_at",
    )
    .maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to update reminder right now.",
      data: null,
    };
  }

  if (!data) {
    return {
      errorMessage: "Pending reminder was not found or is no longer editable.",
      data: null,
    };
  }

  return {
    errorMessage: null,
    data: normalizeTaskReminderRow(data),
  };
}

export async function cancelTaskReminder(
  input: {
    taskId: string;
    reminderId: string;
    status?: unknown;
  },
  options?: { supabase?: SupabaseServerClient; updatedAtIso?: string },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const updatedAtIso = options?.updatedAtIso ?? new Date().toISOString();
  const validationResult = normalizeTaskReminderCancelInput(input);

  if (validationResult.errorMessage || !validationResult.data) {
    return {
      errorMessage: validationResult.errorMessage ?? "Reminder cancel request is invalid.",
      data: null,
    };
  }

  const taskResult = await getVisibleTaskById(supabase, validationResult.data.taskId);
  if (taskResult.errorMessage) {
    return {
      errorMessage: taskResult.errorMessage,
      data: null,
    };
  }

  const { data, error } = await supabase
    .from("task_reminders")
    .update({
      status: validationResult.data.status,
      updated_at: updatedAtIso,
    })
    .eq("id", validationResult.data.reminderId)
    .eq("task_id", validationResult.data.taskId)
    .eq("status", "pending")
    .select(
      "id, task_id, remind_at, channel, status, sent_at, failure_reason, created_at, updated_at",
    )
    .maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to cancel reminder right now.",
      data: null,
    };
  }

  if (!data) {
    return {
      errorMessage: "Pending reminder was not found or is no longer cancellable.",
      data: null,
    };
  }

  return {
    errorMessage: null,
    data: normalizeTaskReminderRow(data),
  };
}
