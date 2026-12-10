import type { AuthenticatedActor, RepositoryResult } from "@ega/application";
import type {
  WorkAnalyticsData,
  WorkAnalyticsQuery,
  WorkAnalyticsRepository,
  WorkBlockRow,
  WorkCheckinRow,
  WorkDrilldownSlice,
  WorkDrilldownSliceQuery,
  WorkReferenceRow,
  WorkSessionRow,
  WorkStatusEventRow,
  WorkTaskRow,
} from "@ega/application/analytics/ports";
import {
  filterWorkDrilldownRows,
  resolveWorkWindow,
} from "@ega/application/analytics/work-report";
import type { SupabaseClient } from "@supabase/supabase-js";

import { sanitizeSupabaseError } from "../supabase/errors";

/**
 * Supabase Work analytics adapter.
 *
 * Owner-scoped under RLS with the request-scoped client: every query pins
 * `owner_user_id = actor.userId` (defense in depth on top of RLS) and is
 * bounded. Sessions use the (owner_user_id, started_at desc) index window
 * [previousStart, end) so previous-window deltas need no second read.
 * Failures propagate as RepositoryResult errors — never fake zero totals.
 */

export const WORK_SESSIONS_LIMIT = 5000;
export const WORK_TASKS_LIMIT = 5000;
export const WORK_EVENTS_LIMIT = 5000;
export const WORK_BLOCKS_LIMIT = 2000;
export const WORK_CHECKINS_LIMIT = 2000;
export const WORK_REFERENCES_LIMIT = 1000;
const DRILLDOWN_FETCH_LIMIT = 2000;

type Row = Record<string, unknown>;

function strOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function numOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function mapSession(row: Row): WorkSessionRow {
  return {
    id: String(row.id ?? ""),
    taskId: String(row.task_id ?? ""),
    workBlockId: strOrNull(row.work_block_id),
    startedAtIso: String(row.started_at ?? ""),
    endedAtIso: strOrNull(row.ended_at),
    actorKind: typeof row.actor_kind === "string" ? row.actor_kind : "unknown",
  };
}

function mapTask(row: Row): WorkTaskRow {
  return {
    id: String(row.id ?? ""),
    title: strOrNull(row.title),
    projectId: strOrNull(row.project_id),
    goalId: strOrNull(row.goal_id),
    estimateMinutes: numOrNull(row.estimate_minutes),
    status: typeof row.status === "string" ? row.status : "todo",
    blockedReason: strOrNull(row.blocked_reason),
    dueDate: strOrNull(row.due_date),
    createdAtIso: String(row.created_at ?? ""),
    archivedAtIso: strOrNull(row.archived_at),
  };
}

export class SupabaseWorkAnalyticsRepository implements WorkAnalyticsRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  private async fetchTasks(actor: AuthenticatedActor, limit: number): Promise<RepositoryResult<WorkTaskRow[]>> {
    const result = await this.supabase
      .from("tasks")
      .select("id, title, project_id, goal_id, estimate_minutes, status, blocked_reason, due_date, created_at, archived_at")
      .eq("owner_user_id", actor.userId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (result.error) return { ok: false, error: sanitizeSupabaseError(result.error) };
    return { ok: true, value: ((result.data ?? []) as unknown as Row[]).map(mapTask) };
  }

  private async fetchReferences(
    actor: AuthenticatedActor,
    options: Readonly<{ tolerateAreaErrors?: boolean }> = {},
  ): Promise<RepositoryResult<{ projects: WorkReferenceRow[]; goals: WorkReferenceRow[]; areas: WorkReferenceRow[] }>> {
    const [projectsRes, goalsRes, areasRes] = await Promise.all([
      this.supabase
        .from("projects")
        .select("id, name, area_id")
        .eq("owner_user_id", actor.userId)
        .limit(WORK_REFERENCES_LIMIT),
      this.supabase
        .from("goals")
        .select("id, title")
        .eq("owner_user_id", actor.userId)
        .limit(WORK_REFERENCES_LIMIT),
      this.supabase
        .from("areas")
        .select("id, name")
        .eq("owner_user_id", actor.userId)
        .limit(WORK_REFERENCES_LIMIT),
    ]);
    if (projectsRes.error) return { ok: false, error: sanitizeSupabaseError(projectsRes.error) };
    if (goalsRes.error) return { ok: false, error: sanitizeSupabaseError(goalsRes.error) };
    // Workspace-only MCP tokens have no direct `areas` access: RLS normally
    // returns [] and must never fail the whole Work report. Only tolerated
    // for MCP-style queries (includeCheckins === false); direct-user reads
    // keep strict error propagation.
    if (areasRes.error && !options.tolerateAreaErrors) return { ok: false, error: sanitizeSupabaseError(areasRes.error) };
    return {
      ok: true,
      value: {
        projects: ((projectsRes.data ?? []) as unknown as Row[]).map((r) => ({
          id: String(r.id ?? ""),
          label: strOrNull(r.name) ?? "Unassigned project",
          areaId: strOrNull(r.area_id),
        })),
        goals: ((goalsRes.data ?? []) as unknown as Row[]).map((r) => ({
          id: String(r.id ?? ""),
          label: strOrNull(r.title) ?? "Unassigned goal",
        })),
        areas: ((areasRes.data ?? []) as unknown as Row[]).map((r) => ({
          id: String(r.id ?? ""),
          label: strOrNull(r.name) ?? "Unassigned area",
        })),
      },
    };
  }

  async listWorkAnalyticsData(
    actor: AuthenticatedActor,
    query: WorkAnalyticsQuery,
  ): Promise<RepositoryResult<WorkAnalyticsData>> {
    let sessionQuery = this.supabase
      .from("task_sessions")
      .select("id, task_id, work_block_id, started_at, ended_at, duration_seconds, actor_kind")
      .eq("owner_user_id", actor.userId)
      .lt("started_at", query.endUtcIso)
      .or(`ended_at.is.null,ended_at.gte.${query.previousStartUtcIso}`)
      .order("started_at", { ascending: false });
    if (query.actor === "owner") {
      sessionQuery = sessionQuery.eq("actor_kind", "owner");
    }
    const mcpStyle = query.includeCheckins === false;
    // All reads are independent: run them concurrently. When
    // `includeCheckins === false` (MCP workspace-only tokens), never touch
    // `daily_checkins` — those tokens have no `personal_ops.read` access and
    // RLS would only return [].
    const [sessionsRes, tasksRes, eventsRes, blocksRes, checkinsRes, refsRes] = await Promise.all([
      sessionQuery.limit(WORK_SESSIONS_LIMIT),
      this.fetchTasks(actor, WORK_TASKS_LIMIT),
      this.supabase
        .from("task_status_events")
        .select("task_id, to_status, occurred_at")
        .eq("owner_user_id", actor.userId)
        .in("to_status", ["done", "complete", "completed"])
        .gte("occurred_at", query.previousStartUtcIso)
        .lt("occurred_at", query.endUtcIso)
        .order("occurred_at", { ascending: true })
        .limit(WORK_EVENTS_LIMIT),
      this.supabase
        .from("daily_work_blocks")
        .select("id, local_date, kind, status, budget_minutes")
        .eq("owner_user_id", actor.userId)
        .eq("kind", "core")
        .gte("local_date", query.startDate)
        .lt("local_date", query.endDateExclusive)
        .limit(WORK_BLOCKS_LIMIT),
      mcpStyle
        ? Promise.resolve({ data: [] as unknown[], error: null })
        : this.supabase
          .from("daily_checkins")
          .select("local_date, overtime_minutes, overtime_reason, personal_minutes")
          .eq("owner_user_id", actor.userId)
          .gte("local_date", query.startDate)
          .lt("local_date", query.endDateExclusive)
          .limit(WORK_CHECKINS_LIMIT),
      this.fetchReferences(actor, { tolerateAreaErrors: mcpStyle }),
    ]);
    if (sessionsRes.error) return { ok: false, error: sanitizeSupabaseError(sessionsRes.error) };
    if (!tasksRes.ok) return tasksRes;
    if (eventsRes.error) return { ok: false, error: sanitizeSupabaseError(eventsRes.error) };
    if (blocksRes.error) return { ok: false, error: sanitizeSupabaseError(blocksRes.error) };
    if (checkinsRes.error) return { ok: false, error: sanitizeSupabaseError(checkinsRes.error) };
    if (!refsRes.ok) return refsRes;

    return {
      ok: true,
      value: {
        sessions: ((sessionsRes.data ?? []) as unknown as Row[]).map(mapSession),
        tasks: tasksRes.value,
        statusEvents: ((eventsRes.data ?? []) as unknown as Row[]).map(
          (r): WorkStatusEventRow => ({
            taskId: strOrNull(r.task_id),
            toStatus: String(r.to_status ?? ""),
            occurredAtIso: String(r.occurred_at ?? ""),
          }),
        ),
        workBlocks: ((blocksRes.data ?? []) as unknown as Row[]).map(
          (r): WorkBlockRow => ({
            id: String(r.id ?? ""),
            localDate: String(r.local_date ?? ""),
            kind: typeof r.kind === "string" ? r.kind : "",
            status: typeof r.status === "string" ? r.status : "",
            budgetMinutes: numOrNull(r.budget_minutes) ?? 0,
          }),
        ),
        checkins: ((checkinsRes.data ?? []) as unknown as Row[]).map(
          (r): WorkCheckinRow => ({
            localDate: String(r.local_date ?? ""),
            overtimeMinutes: numOrNull(r.overtime_minutes),
            overtimeReason: strOrNull(r.overtime_reason),
            personalMinutes: numOrNull(r.personal_minutes),
          }),
        ),
        projects: refsRes.value.projects,
        goals: refsRes.value.goals,
        areas: refsRes.value.areas,
      },
    };
  }

  async listWorkDrilldownSlice(
    actor: AuthenticatedActor,
    query: WorkDrilldownSliceQuery,
  ): Promise<RepositoryResult<WorkDrilldownSlice>> {
    let sessionQuery = this.supabase
      .from("task_sessions")
      .select("id, task_id, work_block_id, started_at, ended_at, duration_seconds, actor_kind")
      .eq("owner_user_id", actor.userId)
      .lt("started_at", query.window.endUtcIso)
      .or(`ended_at.is.null,ended_at.gte.${query.window.startUtcIso}`)
      .order("started_at", { ascending: false });
    if (query.window.actor === "owner") {
      sessionQuery = sessionQuery.eq("actor_kind", "owner");
    }
    const [sessionsRes, tasksRes, refsRes] = await Promise.all([
      sessionQuery.limit(DRILLDOWN_FETCH_LIMIT + 1),
      this.fetchTasks(actor, WORK_TASKS_LIMIT),
      this.fetchReferences(actor, { tolerateAreaErrors: query.window.includeCheckins === false }),
    ]);
    if (sessionsRes.error) return { ok: false, error: sanitizeSupabaseError(sessionsRes.error) };
    if (!tasksRes.ok) return tasksRes;
    if (!refsRes.ok) return refsRes;

    const now = new Date(query.window.nowIso);
    const custom = query.window.from !== undefined && query.window.to !== undefined
      ? { from: query.window.from, to: query.window.to }
      : null;
    const window = resolveWorkWindow(query.window.range, query.window.actor, query.window.timezone, now, custom);
    const rawRows = (sessionsRes.data ?? []) as unknown as Row[];
    const candidatesTruncated = rawRows.length > DRILLDOWN_FETCH_LIMIT;
    const data: WorkAnalyticsData = {
      sessions: rawRows.slice(0, DRILLDOWN_FETCH_LIMIT).map(mapSession),
      tasks: tasksRes.value,
      statusEvents: [],
      workBlocks: [],
      checkins: [],
      projects: refsRes.value.projects,
      goals: refsRes.value.goals,
      areas: refsRes.value.areas,
    };
    const filtered = filterWorkDrilldownRows(data, window, query);
    const limit = Math.max(1, Math.min(500, Math.floor(query.limit) || 1));
    return { ok: true, value: { rows: filtered.rows, hasMore: filtered.hasMore || candidatesTruncated, limit } };
  }
}
