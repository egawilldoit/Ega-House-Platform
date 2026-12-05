/**
 * Web task adapter — thin facade over the focused submodules in
 * `./tasks/` (core scope/auth helpers, reminders, recurrence, mutations,
 * archive/delete, workspace reads, drawer projection). This module keeps
 * every historical public export so existing callers do not change; new
 * code may import the focused submodule directly.
 *
 * Reusable task policy lives in `@ega/application/tasks/*` and
 * `@ega/domain`; the submodules keep request-scoped Supabase I/O, the
 * legacy row/record shapes and web-only side effects (calendar sync jobs,
 * timer guards, recurrence follow-ups, drawer projections).
 */

export { archiveTask, cancelAndArchiveTask, deleteTaskSafely, unarchiveTask, updateTaskArchiveState } from "./tasks/task-archive-service";
export { getTaskDrawerDetail } from "./tasks/task-drawer-service";
export type { TaskDrawerDetail, TaskDrawerDetailResult } from "./tasks/task-drawer-service";
export { createTaskWithOptionalWorkedTime, createTasks, rescheduleTaskDateForOwner, rescheduleTaskScheduledWindowForOwner, updateTaskFieldForOwner, updateTaskInline, updateTaskTimelineSchedule } from "./tasks/task-mutation-service";
export type { TaskCalendarDateMoveField, TaskCalendarRescheduleResult, TaskFieldPatchResult } from "./tasks/task-mutation-service";
export { generateNextTaskForCompletedRecurrence, getTaskRecurrencesForTasks, setTaskRecurrence } from "./tasks/task-recurrence-service";
export { cancelTaskReminder, createTaskEmailReminder, getTaskRemindersForTasks, updateTaskEmailReminder } from "./tasks/task-reminder-service";
export { getAuthenticatedUserId, getTaskScopeSnapshot, resolveSupabaseClient } from "./tasks/task-service-core";
export type { TaskRecord, TaskRecurrenceRecord, TaskReminderRecord, TasksWorkspaceCalendarOptions, TasksWorkspaceData, TasksWorkspaceFilters } from "./tasks/task-service-core";
export { getLeanTasksWorkspace, getTaskById, getTasksSummary, getTasksWorkspaceData } from "./tasks/task-workspace-read-service";
export { TASK_FIELD_PATCH_FIELDS, buildTaskFieldPatchInput, isTaskFieldPatchField } from "@ega/application/tasks/field-patch";
export type { TaskFieldPatchCurrent, TaskFieldPatchField } from "@ega/application/tasks/field-patch";
export { isTaskReminderChannel, isTaskReminderStatus } from "@ega/application/tasks/reminder-input";
export type { TaskReminderChannel, TaskReminderStatus } from "@ega/application/tasks/reminder-input";
export { buildRescheduledWallWindow } from "@ega/application/tasks/schedule-window";
export { getTaskInsertScopeError } from "@ega/application/tasks/scope";
export type { TaskScopeSnapshot } from "@ega/application/tasks/scope";
export { normalizeTaskBlockedReasonInput, validateTaskInlineUpdateInput } from "@ega/application/tasks/write-policy";
export type { ValidateTaskInlineUpdateInput, ValidatedTaskInlineUpdateInput } from "@ega/application/tasks/write-policy";
