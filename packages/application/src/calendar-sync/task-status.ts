import type { AuthenticatedActor } from "../auth/actor";
import {
  applicationFailure,
  applicationSuccess,
  type ApplicationResult,
  type RepositoryResult,
} from "../shared/result";
import { resolveTimeContext, type TimeContextRepository } from "../shared/time-context";
import { buildRescheduledWallWindow } from "../tasks/schedule-window";
import {
  isValidIANATimeZone,
  normalizeTaskScheduleInput,
  normalizeCalendarReminderMinutes,
} from "@ega/domain";

export type CalendarStatusQuery = { taskId?: string; onlyFailed?: boolean; limit?: number };
export type CalendarTaskStatus = {
  taskId: string;
  taskTitle: string;
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  calendarSyncEnabled: boolean;
  calendarReminderMinutes: number;
  linkedEventId: string | null;
  linkedEventProvenance: "active_mapping" | "legacy_unverified" | "none";
  destinationMismatch: boolean;
  syncStatus: "synced" | "pending" | "failed" | "excluded" | "disconnected" | "unscheduled";
  failureReason: string | null;
  exclusionReason: string | null;
  lastSyncedAt: string | null;
  jobStatus: string | null;
  attempts: number | null;
  generation: number | null;
};
export type CalendarRunSummary = {
  id: string;
  status: string;
  retryMode: boolean;
  counts: Record<string, number>;
  failures: { taskId: string; message: string }[];
  lastError: string | null;
  hasMore: boolean;
  startedAt: string;
  completedAt: string | null;
};
export type CalendarTaskSyncStatus = {
  connection: {
    connected: boolean;
    needsReconnect: boolean;
    accountEmail: string | null;
    calendarId: string;
    destinationKey: string | null;
  };
  run: CalendarRunSummary | null;
  pausedRun: CalendarRunSummary | null;
  tasks: CalendarTaskStatus[];
};
export type CalendarConflict = {
  taskId: string;
  title: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
};
export type CalendarRetryResult =
  | { ok: false; reason: string }
  | {
      ok: true;
      queued: {
        queued: boolean;
        taskId: string;
        eventId: string;
        generation: number;
        operation: string;
      }[];
    };
export interface CalendarTaskStatusRepository {
  getStatus(
    actor: AuthenticatedActor,
    query: CalendarStatusQuery,
  ): Promise<RepositoryResult<CalendarTaskSyncStatus>>;
  findConflicts(
    actor: AuthenticatedActor,
    taskId: string,
    start: string,
    end: string,
  ): Promise<RepositoryResult<CalendarConflict[]>>;
  retry(actor: AuthenticatedActor, taskId?: string): Promise<RepositoryResult<CalendarRetryResult>>;
}
export async function getTaskCalendarSyncStatus(
  actor: AuthenticatedActor,
  repository: CalendarTaskStatusRepository,
  query: CalendarStatusQuery,
) {
  if (
    query.limit !== undefined &&
    (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 50)
  )
    return applicationFailure("Limit must be between 1 and 50.", "validation");
  const result = await repository.getStatus(actor, query);
  return result.ok
    ? applicationSuccess(result.value)
    : applicationFailure("Unable to load Calendar sync status.", result.error.code);
}
export type PreviewTaskRescheduleInput = {
  taskId: string;
  start?: string;
  end?: string;
  targetDate?: string;
  targetTime?: string;
  timezone?: string;
  calendarSyncEnabled?: boolean;
  calendarReminderMinutes?: number;
};
export async function previewTaskReschedule(
  actor: AuthenticatedActor,
  deps: { repository: CalendarTaskStatusRepository; timeContext: TimeContextRepository },
  input: PreviewTaskRescheduleInput,
): Promise<
  ApplicationResult<{
    taskId: string;
    taskTitle: string;
    current: Pick<
      CalendarTaskStatus,
      "scheduledStartAt" | "scheduledEndAt" | "calendarSyncEnabled" | "linkedEventId"
    >;
    proposed: {
      scheduledStartAt: string;
      scheduledEndAt: string;
      durationMinutes: number;
      calendarSyncEnabled: boolean;
      calendarReminderMinutes: number;
      timezone: string;
    };
    calendarImpact: {
      action: "update_existing_event" | "create_event" | "delete_event" | "no_calendar_change";
      eventId: string | null;
      willReuseEventId: boolean;
      connectionReady: boolean;
      warning: string | null;
    };
    conflicts: CalendarConflict[];
  }>
> {
  if (input.timezone !== undefined && !isValidIANATimeZone(input.timezone))
    return applicationFailure("Schedule timezone is invalid.", "validation");
  if (
    (input.targetDate !== undefined && (input.start !== undefined || input.end !== undefined)) ||
    (input.targetDate === undefined && (!input.start || !input.end)) ||
    (input.targetTime !== undefined && input.targetDate === undefined)
  )
    return applicationFailure(
      "Provide start and end, or targetDate with optional targetTime.",
      "validation",
    );
  const status = await deps.repository.getStatus(actor, { taskId: input.taskId });
  if (!status.ok)
    return applicationFailure("Unable to load Calendar sync status.", status.error.code);
  const task = status.value.tasks.find((t) => t.taskId === input.taskId);
  if (!task) return applicationFailure("Task not found.", "notFound");
  const time = await resolveTimeContext(actor, deps.timeContext, {
    requestedTimezone: input.timezone,
  });
  if (!time.ok) return time;
  let start = input.start,
    end = input.end;
  if (input.targetDate) {
    if (!task.scheduledStartAt || !task.scheduledEndAt)
      return applicationFailure("Task has no scheduled block to shift.", "validation");
    const window = buildRescheduledWallWindow({
      currentStartIso: task.scheduledStartAt,
      currentEndIso: task.scheduledEndAt,
      timezone: time.data.timezone,
      targetDate: input.targetDate,
      targetTime: input.targetTime,
    });
    if (window.errorMessage !== null) return applicationFailure(window.errorMessage, "validation");
    start = window.startLocal;
    end = window.endLocal;
  }
  const schedule = normalizeTaskScheduleInput({
    scheduledStartAt: start,
    scheduledEndAt: end,
    timezone: time.data.timezone,
  });
  if (schedule.error || !schedule.scheduledStartAtIso || !schedule.scheduledEndAtIso)
    return applicationFailure(schedule.error ?? "Schedule is required.", "validation");
  const conflicts = await deps.repository.findConflicts(
    actor,
    task.taskId,
    schedule.scheduledStartAtIso,
    schedule.scheduledEndAtIso,
  );
  if (!conflicts.ok)
    return applicationFailure("Unable to check schedule conflicts.", conflicts.error.code);
  const enabled = input.calendarSyncEnabled ?? task.calendarSyncEnabled;
  const linked = task.linkedEventProvenance === "active_mapping" ? task.linkedEventId : null;
  const ready = status.value.connection.connected && !status.value.connection.needsReconnect;
  const eligible = task.exclusionReason === null || task.exclusionReason === "opted_out";
  const action = !ready
    ? "no_calendar_change"
    : !enabled || !eligible
      ? linked
        ? "delete_event"
        : "no_calendar_change"
      : linked
        ? "update_existing_event"
        : "create_event";
  return applicationSuccess({
    taskId: task.taskId,
    taskTitle: task.taskTitle,
    current: {
      scheduledStartAt: task.scheduledStartAt,
      scheduledEndAt: task.scheduledEndAt,
      calendarSyncEnabled: task.calendarSyncEnabled,
      linkedEventId: task.linkedEventId,
    },
    proposed: {
      scheduledStartAt: schedule.scheduledStartAtIso,
      scheduledEndAt: schedule.scheduledEndAtIso,
      durationMinutes:
        (Date.parse(schedule.scheduledEndAtIso) - Date.parse(schedule.scheduledStartAtIso)) / 60000,
      calendarSyncEnabled: enabled,
      calendarReminderMinutes: normalizeCalendarReminderMinutes(
        input.calendarReminderMinutes ?? task.calendarReminderMinutes,
      ),
      timezone: time.data.timezone,
    },
    calendarImpact: {
      action,
      eventId: linked,
      willReuseEventId: linked !== null && action === "update_existing_event",
      connectionReady: ready,
      warning: !ready
        ? "Calendar is disconnected or needs reconnection."
        : task.linkedEventProvenance === "legacy_unverified" || task.destinationMismatch
          ? "Legacy or other-destination event linkage is not reused."
          : null,
    },
    conflicts: conflicts.value,
  });
}
