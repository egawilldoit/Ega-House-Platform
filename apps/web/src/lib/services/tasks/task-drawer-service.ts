import { getTaskTrackedTimeSummary } from "@/lib/task-session";
import { getTaskDependencyDetail, type TaskDependencyDetail } from "@/lib/services/task-dependency-service";

import { type SupabaseServerClient, getAuthenticatedUserId, resolveSupabaseClient } from "./task-service-core";

/**
 * Minimal projection the task drawer needs for its header and read-only
 * metadata. Mutations keep using the existing validated update services.
 */
export type TaskDrawerDetail = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  start_date: string | null;
  due_date: string | null;
  estimate_minutes: number | null;
  blocked_reason: string | null;
  project_id: string | null;
  goal_id: string | null;
  archived_at: string | null;
  /** Blocked-by dependency detail, loaded with the drawer row. */
  dependencies: TaskDependencyDetail | null;
  dependencyError: string | null;
  /**
   * Lifetime tracked seconds from the canonical timer total. `null` means the
   * session query failed: the drawer must not present that as zero tracked.
   */
  tracked_seconds: number | null;
  /** A running session is included, so the total is still moving. */
  has_open_session: boolean;
};

/**
 * Load one task for the detail drawer, scoped to the authenticated owner.
 *
 * RLS already restricts rows to the caller; the explicit `owner_user_id` filter
 * makes the intent local and keeps an unknown id indistinguishable from another
 * owner's id (both `unavailable`), so the drawer cannot disclose that a task
 * exists elsewhere. A query error is reported as `error`, never as a missing
 * task.
 */
export type TaskDrawerDetailResult =
  | { kind: "found"; task: TaskDrawerDetail }
  | { kind: "unavailable" }
  | { kind: "error" };

export async function getTaskDrawerDetail(
  taskId: string,
  options?: { supabase?: SupabaseServerClient },
): Promise<TaskDrawerDetailResult> {
  const normalizedId = taskId.trim();
  if (!normalizedId) return { kind: "unavailable" };

  const supabase = await resolveSupabaseClient(options?.supabase);
  const userId = await getAuthenticatedUserId(supabase);
  if (!userId) return { kind: "unavailable" };

  const { data, error } = await supabase
    .from("tasks")
    .select(
      "id, title, description, status, priority, start_date, due_date, estimate_minutes, blocked_reason, project_id, goal_id, archived_at",
    )
    .eq("id", normalizedId)
    .eq("owner_user_id", userId)
    .maybeSingle();

  // A missing row (unknown id or another owner's task under RLS) is
  // indistinguishable; a query error is an operational failure and must not be
  // reported to the user as "deleted".
  if (error) return { kind: "error" };
  if (!data) return { kind: "unavailable" };

  const dependencyResult = await getTaskDependencyDetail(normalizedId, { supabase });
  // The task id was resolved from an owner-scoped row, and task_sessions is
  // RLS-scoped too, so the session total cannot read another owner's history.
  const trackedResult = await getTaskTrackedTimeSummary(supabase, [data.id]);
  const trackedSeconds = trackedResult.data
    ? trackedResult.data.trackedSecondsByTask[data.id] ?? 0
    : null;

  return {
    kind: "found",
    task: {
      ...(data as Omit<
        TaskDrawerDetail,
        "dependencies" | "dependencyError" | "tracked_seconds" | "has_open_session"
      >),
      dependencies: dependencyResult.data,
      dependencyError: dependencyResult.errorMessage,
      tracked_seconds: trackedSeconds,
      has_open_session: trackedResult.data
        ? trackedResult.data.openSessionTaskIds.includes(data.id)
        : false,
    },
  };
}
