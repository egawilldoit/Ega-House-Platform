import { createClient } from "@/lib/supabase/server";
import type { TaskViewFilter as TaskArchiveViewFilter } from "@/lib/task-archive";
import type { Json, TablesInsert } from "@/lib/supabase/database.types";
import { type TaskCalendarProjection } from "@/lib/task-calendar";
import type { TaskCalendarDateField, TaskCalendarView } from "@/lib/task-list";
import { type TaskRecurrenceRule } from "@/lib/task-recurrence";
import { type TaskPriority, type TaskStatus } from "@/lib/task-domain";
import { getVerifiedUserId } from "@/lib/services/auth-service";
import { enqueueCalendarSyncJob } from "@/lib/services/calendar-sync-service";
import type { GoogleCalendarClient } from "@/lib/services/google-calendar-service";
import type { TaskReminderChannel, TaskReminderStatus } from "@ega/application/tasks/reminder-input";
import type { TaskScopeSnapshot } from "@ega/application/tasks/scope";
import { type TaskDueFilter, type TaskSortValue, type TaskViewDefinition } from "@/lib/task-list";
import { isMissingTasksArchivedAtColumn, isMissingSupabaseColumn, isMissingTasksBlockedReasonColumn } from "@/lib/supabase-error";
import { BLOCKED_SAVED_VIEW_DEFINITION, BLOCKED_SAVED_VIEW_ID, DEEP_WORK_SAVED_VIEW_DEFINITION, DEEP_WORK_SAVED_VIEW_ID, DUE_THIS_WEEK_SAVED_VIEW_DEFINITION, DUE_THIS_WEEK_SAVED_VIEW_ID, QUICK_WINS_SAVED_VIEW_DEFINITION, QUICK_WINS_SAVED_VIEW_ID } from "@/lib/task-saved-views";

/**
 * Web task adapter.
 *
 * Reusable task policy lives in `@ega/application/tasks/*` and `@ega/domain`;
 * this module keeps request-scoped Supabase I/O, the legacy row/record shapes
 * and web-only side effects (calendar sync jobs, timer guards, recurrence
 * follow-ups, drawer projections). The precise residual inventory and its
 * reasons are recorded in
 * `docs/agent-context/task-authority-consolidation.md`.
 */
export type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

export type CreateTasksOptions = {
  supabase?: SupabaseServerClient;
  /** @deprecated Calendar sync is queued through calendar_sync_jobs. */
  calendarClient?: Pick<GoogleCalendarClient, "createEvent">;
  /**
   * Canonical account IANA timezone used as the default recurrence timezone
   * when the caller does not supply an explicit one.
   */
  recurrenceDefaultTimezone?: string;
  /**
   * Canonical account local date (YYYY-MM-DD) from the owner's Time Context.
   * Used as the recurrence anchor fallback instead of the runtime-local date
   * so web writes agree with the Hono transport near account midnight.
   */
  fallbackAnchorDate?: string;
};

export type TaskSavedViewSelectRow = {
  id: string;
  name: string;
  status: string | null;
  project_id: string | null;
  goal_id: string | null;
  due_filter: string | null;
  sort_value: string | null;
  definition_json?: Json | null;
  updated_at: string;
};

export type TaskReminderRecord = {
  id: string;
  task_id: string;
  remind_at: string;
  channel: TaskReminderChannel;
  status: TaskReminderStatus;
  sent_at: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type TaskRecurrenceRecord = {
  id: string;
  task_id: string;
  rule: TaskRecurrenceRule;
  anchor_date: string;
  timezone: string;
  next_occurrence_date: string;
  last_generated_at: string | null;
  created_at: string;
  updated_at: string;
};

export type TasksWorkspaceFilters = {
  activeStatus: TaskStatus | null;
  requestedProjectId: string | null;
  requestedGoalId: string | null;
  activeDueFilter: TaskDueFilter;
  activeSort: TaskSortValue;
  activeView: TaskArchiveViewFilter;
  activeTasksOnly?: boolean;
  activePriorityValues?: ReadonlyArray<TaskPriority>;
  activeEstimateMinMinutes?: number | null;
  activeEstimateMaxMinutes?: number | null;
  activeDueWithinDays?: number | null;
  /** Canonical toolbar definition; supersedes the legacy fields above. */
  view?: TaskViewDefinition;
};

export type TasksWorkspaceData = {
  projects: Array<{ id: string; name: string; slug?: string | null }>;
  goals: Array<{ id: string; title: string; project_id: string }>;
  tasks: Array<{
    id: string;
    title: string;
    description: string | null;
    blocked_reason: string | null;
    status: string;
    priority: string;
    start_date: string | null;
    due_date: string | null;
    planned_for_date: string | null;
    scheduled_start_at: string | null;
    scheduled_end_at: string | null;
    calendar_sync_enabled: boolean;
    calendar_reminder_minutes: number;
    calendar_event_id?: string | null;
    estimate_minutes: number | null;
    updated_at: string;
    completed_at: string | null;
    project_id: string;
    goal_id: string | null;
    focus_rank: number | null;
    board_rank: string | null;
    created_at?: string | null;
    archived_at: string | null;
    archived_by: string | null;
    projects: { name: string; slug?: string | null } | null;
    goals: { title: string } | null;
    task_reminders: TaskReminderRecord[];
    task_recurrences: TaskRecurrenceRecord[];
  }>;
  summary: {
    total: number;
    active: number;
    archived: number;
  };
  taskTotalDurations: Record<string, number>;
  /** Tasks with a running session; their tracked total still moves. */
  taskOpenSessionIds: string[];
  savedViews: Array<{
    id: string;
    name: string;
    status: string | null;
    project_id: string | null;
    goal_id: string | null;
    due_filter: string;
    sort_value: string;
    definition_json: Json | null;
    updated_at: string;
    is_default?: boolean;
  }>;
  savedViewsUnavailable: boolean;
  activeProjectId: string | null;
  activeGoalId: string | null;
  /** Canonical view after owner-scope sanitization. */
  view: TaskViewDefinition;
  /** Exact owner-scoped matches before the row ceiling, when countable. */
  filteredTotal: number;
  /** Rows actually loaded into `tasks`. */
  loadedCount: number;
  truncated: boolean;
  /** Present only when the calendar layout requested a visible window. */
  calendar: TaskCalendarProjection | null;
};

export type TasksWorkspaceCalendarOptions = {
  view: TaskCalendarView;
  dateField: TaskCalendarDateField;
  anchorDate: string;
  timezone: string;
};

export type TaskRecord = TasksWorkspaceData["tasks"][number];

export const SYSTEM_TASK_SAVED_VIEWS = [
  {
    id: DEEP_WORK_SAVED_VIEW_ID,
    name: "Deep Work",
    definition_json: DEEP_WORK_SAVED_VIEW_DEFINITION,
  },
  {
    id: QUICK_WINS_SAVED_VIEW_ID,
    name: "Quick Wins",
    definition_json: QUICK_WINS_SAVED_VIEW_DEFINITION,
  },
  {
    id: BLOCKED_SAVED_VIEW_ID,
    name: "Blocked",
    definition_json: BLOCKED_SAVED_VIEW_DEFINITION,
  },
  {
    id: DUE_THIS_WEEK_SAVED_VIEW_ID,
    name: "Due This Week",
    definition_json: DUE_THIS_WEEK_SAVED_VIEW_DEFINITION,
  },
] as const;

type CreateTaskScopeErrorResult = {
  errorMessage: string;
};

type CreateTaskScopeSuccessResult = {
  errorMessage: null;
  scope: TaskScopeSnapshot;
};

export async function resolveSupabaseClient(supabase?: SupabaseServerClient) {
  if (supabase) {
    return supabase;
  }

  return createClient();
}

export async function getAuthenticatedUserId(supabase: SupabaseServerClient) {
  if (!("auth" in supabase) || typeof supabase.auth?.getUser !== "function") {
    return null;
  }

  // Request-memoized by client identity (see auth-service): every read path
  // that resolved the default client in this request shares one verification.
  return getVerifiedUserId({ supabase });
}

export async function enqueueCreatedTasksForCalendarSync(
  supabase: SupabaseServerClient,
  taskRows: TablesInsert<"tasks">[],
  createdTaskIds: string[],
) {
  const syncErrors: string[] = [];

  if (createdTaskIds.length === 0) {
    return syncErrors;
  }

  const candidateRows = taskRows
    .map((task, index) => ({ task, taskId: createdTaskIds[index] }))
    .filter(({ task, taskId }) => Boolean(taskId && task.calendar_sync_enabled));

  if (candidateRows.length === 0) {
    return syncErrors;
  }

  const ownerUserId = await getAuthenticatedUserId(supabase);
  if (!ownerUserId) {
    return syncErrors;
  }

  for (const { taskId } of candidateRows) {
    const enqueueResult = await enqueueCalendarSyncJob(
      {
        taskId,
        ownerUserId,
        operation: "upsert",
      },
      { supabase },
    );

    if (enqueueResult.errorMessage) {
      syncErrors.push(enqueueResult.errorMessage);
    }
  }

  return syncErrors;
}

export function isTasksBlockedReasonMissing(
  error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null,
) {
  return isMissingTasksBlockedReasonColumn(error);
}

export function isTasksArchivedAtMissing(
  error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null,
) {
  return isMissingTasksArchivedAtColumn(error);
}

export function isTaskSavedViewDefinitionJsonMissing(
  error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null,
) {
  return isMissingSupabaseColumn(error, "public.task_saved_views", "definition_json");
}

export async function getVisibleTaskScope(
  supabase: SupabaseServerClient,
): Promise<CreateTaskScopeErrorResult | CreateTaskScopeSuccessResult> {
  const [projectsResult, goalsResult] = await Promise.all([
    supabase.from("projects").select("id"),
    supabase.from("goals").select("id, project_id"),
  ]);

  if (projectsResult.error || goalsResult.error) {
    return {
      errorMessage: "Unable to validate task scope right now.",
    };
  }

  return {
    errorMessage: null,
    scope: {
      projectIds: new Set((projectsResult.data ?? []).map((project) => project.id)),
      goalsById: new Map((goalsResult.data ?? []).map((goal) => [goal.id, goal])),
    },
  };
}

export async function getTaskScopeSnapshot(options?: { supabase?: SupabaseServerClient }) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const scopeResult = await getVisibleTaskScope(supabase);

  if (scopeResult.errorMessage !== null) {
    return {
      errorMessage: scopeResult.errorMessage,
      data: null,
    };
  }

  return {
    errorMessage: null,
    data: scopeResult.scope,
  };
}
/** Keep `.in()` URLs bounded when a filtered view loads thousands of rows. */
const TASK_ID_QUERY_CHUNK = 200;

export function chunkTaskIds(taskIds: string[]) {
  const chunks: string[][] = [];
  for (let index = 0; index < taskIds.length; index += TASK_ID_QUERY_CHUNK) {
    chunks.push(taskIds.slice(index, index + TASK_ID_QUERY_CHUNK));
  }
  return chunks;
}
export async function getVisibleTaskById(supabase: SupabaseServerClient, taskId: string) {
  const userId = await getAuthenticatedUserId(supabase);
  let query = supabase
    .from("tasks")
    .select(userId ? "id, owner_user_id" : "id")
    .eq("id", taskId);

  if (userId) {
    query = query.eq("owner_user_id", userId);
  }

  const { data, error } = await query.maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to load task right now.",
      data: null,
    };
  }

  if (!data) {
    return {
      errorMessage: "Task was not found or is no longer available.",
      data: null,
    };
  }

  return {
    errorMessage: null,
    data,
  };
}
