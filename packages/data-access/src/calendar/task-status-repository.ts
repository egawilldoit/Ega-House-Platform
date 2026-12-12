import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "@ega/application/auth/actor";
import type { RepositoryResult } from "@ega/application";
import type {
  CalendarTaskStatusRepository,
  CalendarStatusQuery,
  CalendarTaskSyncStatus,
  CalendarRetryResult,
  CalendarConflict,
} from "@ega/application/calendar-sync/task-status";

/** Uses only sanitized owner RPCs. This adapter never reads integration credentials. */
export class SupabaseCalendarTaskStatusRepository implements CalendarTaskStatusRepository {
  constructor(private readonly client: SupabaseClient) {}
  async getStatus(
    _actor: AuthenticatedActor,
    query: CalendarStatusQuery,
  ): Promise<RepositoryResult<CalendarTaskSyncStatus>> {
    const { data, error } = await this.client.rpc("mcp_get_calendar_sync_status", {
      p_task_id: query.taskId ?? null,
      p_only_failed: query.onlyFailed ?? false,
      p_limit: query.limit ?? 20,
    });
    if (error || !data) return { ok: false, error: { code: "unknown" } };
    // The RPC constructs this explicit sanitized wire contract, never a table row.
    return { ok: true, value: data as CalendarTaskSyncStatus };
  }
  async retry(
    _actor: AuthenticatedActor,
    taskId?: string,
  ): Promise<RepositoryResult<CalendarRetryResult>> {
    const { data, error } = await this.client.rpc("mcp_retry_calendar_sync", {
      p_task_id: taskId ?? null,
    });
    if (error || !data) return { ok: false, error: { code: "unknown" } };
    return { ok: true, value: data as CalendarRetryResult };
  }
  async findConflicts(
    actor: AuthenticatedActor,
    taskId: string,
    start: string,
    end: string,
  ): Promise<RepositoryResult<CalendarConflict[]>> {
    const { data, error } = await this.client
      .from("tasks")
      .select("id,title,scheduled_start_at,scheduled_end_at")
      .eq("owner_user_id", actor.userId)
      .neq("id", taskId)
      .is("archived_at", null)
      // Completed/canceled tasks no longer occupy a focus window, so they are
      // not reschedule conflicts even when their old timestamps overlap.
      .not("status", "in", "(done,canceled)")
      .lt("scheduled_start_at", end)
      .gt("scheduled_end_at", start)
      .order("scheduled_start_at");
    if (error) return { ok: false, error: { code: "unknown" } };
    return {
      ok: true,
      value: (data ?? []).map((row) => ({
        taskId: String(row.id),
        title: String(row.title),
        scheduledStartAt: String(row.scheduled_start_at),
        scheduledEndAt: String(row.scheduled_end_at),
      })),
    };
  }
}
