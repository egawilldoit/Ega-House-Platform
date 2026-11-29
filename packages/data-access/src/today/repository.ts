import type {
  AuthenticatedActor,
  RepositoryResult,
  TodayActiveTimer,
  TodayScheduleRepository,
  WorkBlockAssignment,
  TodayReadPort,
  TodaySourceTask,
  TodayTimerSnapshot,
} from "@ega/application";
import { partitionWorkBlockExecution } from "@ega/application";
import type { DailyWorkBlock, RoutineBlock, RoutineFields, WorkBlockFields, WorkBlockStatus } from "@ega/domain";
import type { SupabaseClient } from "@supabase/supabase-js";

import { sanitizeSupabaseError } from "../supabase/errors";
import {
  excludeArchivedAncestry,
  loadArchivedAncestorScope,
  type ArchivedAncestorScope,
} from "../tasks/archived-ancestry";

type Row = Record<string, unknown>;

const TASK_SELECT = [
  "id",
  "title",
  "description",
  "blocked_reason",
  "status",
  "priority",
  "due_date",
  "estimate_minutes",
  "scheduled_start_at",
  "scheduled_end_at",
  "focus_rank",
  "planned_for_date",
  "updated_at",
  "completed_at",
  "projects(name, slug)",
  "goals(title)",
].join(",");

const SESSION_SELECT = "id, task_id, started_at, ended_at, duration_seconds";

function asRows(value: unknown): Row[] {
  return (value ?? []) as Row[];
}

function asNullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number"
    ? value
    : value === null || value === undefined
      ? null
      : Number(value);
}

function mapTask(row: Row): TodaySourceTask {
  const projects = row.projects as { name?: string | null; slug?: string | null } | null | undefined;
  const goals = row.goals as { title?: string | null } | null | undefined;
  return {
    id: String(row.id),
    title: String(row.title),
    description: asNullableString(row.description),
    blockedReason: asNullableString(row.blocked_reason),
    status: String(row.status),
    priority: String(row.priority),
    dueDate: asNullableString(row.due_date),
    estimateMinutes: asNullableNumber(row.estimate_minutes),
    scheduledStartAt: asNullableString(row.scheduled_start_at),
    scheduledEndAt: asNullableString(row.scheduled_end_at),
    focusRank: asNullableNumber(row.focus_rank),
    plannedForDate: asNullableString(row.planned_for_date),
    updatedAt: String(row.updated_at),
    completedAt: asNullableString(row.completed_at),
    projectName: projects?.name ?? null,
    projectSlug: projects?.slug ?? null,
    goalTitle: goals?.title ?? null,
  };
}

function mapRoutine(row: Row): RoutineBlock {
  return {
    id: String(row.id), title: String(row.title),
    kind: row.kind === "optional" || row.kind === "break" ? row.kind : "core",
    weekdays: Array.isArray(row.weekdays) ? row.weekdays.map(Number) : [],
    startLocalTime: String(row.start_local_time).slice(0, 5), endLocalTime: String(row.end_local_time).slice(0, 5),
    budgetMinutes: Number(row.budget_minutes), projectId: asNullableString(row.project_id),
    areaId: asNullableString(row.area_id), sortOrder: Number(row.sort_order), enabled: row.enabled === true,
  };
}

function mapBlock(row: Row): DailyWorkBlock {
  const { kind, status } = row;
  return {
    id: String(row.id), title: String(row.title), localDate: String(row.local_date),
    routineBlockId: asNullableString(row.routine_block_id),
    kind: kind === "optional" || kind === "break" || kind === "meeting" ? kind : "core",
    status: status === "active" || status === "completed" || status === "skipped" ? status : "planned",
    startsAt: new Date(String(row.starts_at)).toISOString(), endsAt: new Date(String(row.ends_at)).toISOString(),
    budgetMinutes: Number(row.budget_minutes), projectId: asNullableString(row.project_id),
    areaId: asNullableString(row.area_id), sortOrder: Number(row.sort_order),
    updatedAt: asNullableString(row.updated_at),
  };
}

function blockValues(block: WorkBlockFields) {
  return {
    local_date: block.localDate, routine_block_id: block.routineBlockId, title: block.title,
    kind: block.kind, starts_at: block.startsAt, ends_at: block.endsAt,
    budget_minutes: block.budgetMinutes, project_id: block.projectId, area_id: block.areaId,
    sort_order: block.sortOrder,
  };
}

export class SupabaseTodayReadPort implements TodayReadPort, TodayScheduleRepository {
  private archivedAncestorScope: Promise<RepositoryResult<ArchivedAncestorScope>> | null = null;

  constructor(private readonly supabase: SupabaseClient) {}

  /**
   * Parent-ancestry scope is request-scoped and identical for every Today
   * query, so it is loaded once per port instance instead of once per list.
   */
  private loadArchivedAncestorScope(
    actor: AuthenticatedActor,
  ): Promise<RepositoryResult<ArchivedAncestorScope>> {
    this.archivedAncestorScope ??= loadArchivedAncestorScope(this.supabase, actor.userId);
    return this.archivedAncestorScope;
  }

  async listRoutine(actor: AuthenticatedActor): Promise<RepositoryResult<RoutineBlock[]>> {
    const result = await this.supabase.from("routine_blocks").select()
      .eq("owner_user_id", actor.userId).order("sort_order").order("id");
    return result.error
      ? { ok: false, error: sanitizeSupabaseError(result.error) }
      : { ok: true, value: asRows(result.data).map(mapRoutine) };
  }

  async saveRoutine(actor: AuthenticatedActor, id: string | null, fields: RoutineFields): Promise<RepositoryResult<RoutineBlock>> {
    const row = {
      owner_user_id: actor.userId, title: fields.title, kind: fields.kind, weekdays: fields.weekdays,
      start_local_time: fields.startLocalTime, end_local_time: fields.endLocalTime,
      budget_minutes: fields.budgetMinutes, project_id: fields.projectId, area_id: fields.areaId,
      sort_order: fields.sortOrder, enabled: fields.enabled, updated_at: new Date().toISOString(),
    };
    const table = this.supabase.from("routine_blocks");
    const write = id ? table.update(row).eq("id", id).eq("owner_user_id", actor.userId) : table.insert(row);
    const result = await write.select().maybeSingle();
    if (result.error) return { ok: false, error: sanitizeSupabaseError(result.error) };
    return result.data ? { ok: true, value: mapRoutine(result.data) } : { ok: false, error: { code: "notFound" } };
  }

  async deleteRoutine(actor: AuthenticatedActor, id: string): Promise<RepositoryResult<void>> {
    const result = await this.supabase.from("routine_blocks").delete()
      .eq("owner_user_id", actor.userId).eq("id", id);
    return result.error ? { ok: false, error: sanitizeSupabaseError(result.error) } : { ok: true, value: undefined };
  }

  async listBlocks(actor: AuthenticatedActor, date: string): Promise<RepositoryResult<DailyWorkBlock[]>> {
    const result = await this.supabase.from("daily_work_blocks").select()
      .eq("owner_user_id", actor.userId).eq("local_date", date)
      .order("starts_at").order("sort_order").order("id");
    return result.error
      ? { ok: false, error: sanitizeSupabaseError(result.error) }
      : { ok: true, value: asRows(result.data).map(mapBlock) };
  }

  async listCompletedRoutineBlocks(
    actor: AuthenticatedActor,
    startDate: string,
    endDate: string,
  ): Promise<RepositoryResult<Pick<DailyWorkBlock, "routineBlockId" | "title" | "localDate">[]>> {
    const blocks: Pick<DailyWorkBlock, "routineBlockId" | "title" | "localDate">[] = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const result = await this.supabase.from("daily_work_blocks")
        .select("routine_block_id, title, local_date")
        .eq("owner_user_id", actor.userId).eq("status", "completed")
        .in("kind", ["core", "optional"]).gte("local_date", startDate).lte("local_date", endDate)
        .order("local_date").order("id").range(offset, offset + pageSize - 1);
      if (result.error) return { ok: false, error: sanitizeSupabaseError(result.error) };
      blocks.push(...result.data.map((row) => ({
        routineBlockId: asNullableString(row.routine_block_id),
        title: String(row.title),
        localDate: String(row.local_date),
      })));
      if (result.data.length < pageSize) return { ok: true, value: blocks };
    }
  }

  async materialize(actor: AuthenticatedActor, date: string, blocks: WorkBlockFields[]): Promise<RepositoryResult<DailyWorkBlock[]>> {
    const result = await this.supabase.rpc("materialize_daily_work_blocks", {
      day_key: date,
      projection: blocks.map(blockValues),
    });
    return result.error
      ? { ok: false, error: sanitizeSupabaseError(result.error) }
      : { ok: true, value: asRows(result.data).filter((row) => row.owner_user_id === actor.userId).map(mapBlock) };
  }

  async listAssignments(actor: AuthenticatedActor, date: string): Promise<RepositoryResult<WorkBlockAssignment[]>> {
    const ancestorScope = await this.loadArchivedAncestorScope(actor);
    if (!ancestorScope.ok) return ancestorScope;
    const assignments: WorkBlockAssignment[] = [];
    const pageSize = 200;
    for (let offset = 0; ; offset += pageSize) {
      const memberships = await this.supabase.from("daily_work_block_tasks")
        .select("task_id, daily_work_block_id").eq("owner_user_id", actor.userId).eq("local_date", date)
        .order("sort_order").order("id").range(offset, offset + pageSize - 1);
      if (memberships.error) return { ok: false, error: sanitizeSupabaseError(memberships.error) };
      if (!memberships.data.length) break;
      const tasks = await excludeArchivedAncestry(this.supabase.from("tasks").select(TASK_SELECT)
        .eq("owner_user_id", actor.userId).is("archived_at", null)
        .in("id", memberships.data.map((membership) => membership.task_id)), ancestorScope.value);
      if (tasks.error) return { ok: false, error: sanitizeSupabaseError(tasks.error) };
      const byId = new Map(asRows(tasks.data).map(mapTask).map((task) => [task.id, task]));
      for (const membership of memberships.data) {
        const task = byId.get(membership.task_id);
        if (task) assignments.push({ blockId: membership.daily_work_block_id, task });
      }
      if (memberships.data.length < pageSize) break;
    }
    return { ok: true, value: assignments };
  }

  async searchAssignableTasks(actor: AuthenticatedActor, search: string): Promise<RepositoryResult<Array<{ id: string; title: string }>>> {
    const scope = await this.loadArchivedAncestorScope(actor);
    if (!scope.ok) return scope;
    let query = excludeArchivedAncestry(this.supabase.from("tasks").select("id, title")
      .eq("owner_user_id", actor.userId).is("archived_at", null).in("status", ["todo", "in_progress", "blocked"]), scope.value);
    if (search) {
      query = query.ilike("title", `%${search.replace(/[\\%_]/g, "\\$&")}%`);
    }
    const result = await query.order("updated_at", { ascending: false }).order("id").limit(25);
    return result.error ? { ok: false, error: sanitizeSupabaseError(result.error) } : { ok: true, value: result.data };
  }

  async setAssignment(actor: AuthenticatedActor, date: string, taskId: string, blockId: string | null, expectedBlockId?: string): Promise<RepositoryResult<void>> {
    const table = this.supabase.from("daily_work_block_tasks");
    if (blockId) {
      const scope = await this.loadArchivedAncestorScope(actor);
      if (!scope.ok) return scope;
      const task = await excludeArchivedAncestry(this.supabase.from("tasks").select("id")
        .eq("owner_user_id", actor.userId).is("archived_at", null).eq("id", taskId), scope.value).maybeSingle();
      if (task.error) return { ok: false, error: sanitizeSupabaseError(task.error) };
      if (!task.data) return { ok: false, error: { code: "notFound" } };
    }
    const removeAssignment = () => {
      const query = table.delete().eq("owner_user_id", actor.userId).eq("local_date", date).eq("task_id", taskId);
      return expectedBlockId ? query.eq("daily_work_block_id", expectedBlockId) : query;
    };
    const result = blockId
      ? await table.upsert({ owner_user_id: actor.userId, local_date: date, task_id: taskId, daily_work_block_id: blockId },
        { onConflict: "owner_user_id,local_date,task_id" })
      : await removeAssignment();
    return result.error ? { ok: false, error: sanitizeSupabaseError(result.error) } : { ok: true, value: undefined };
  }

  async transition(actor: AuthenticatedActor, block: DailyWorkBlock, status: WorkBlockStatus): Promise<RepositoryResult<void>> {
    const result = await this.supabase.from("daily_work_blocks").update({ status, updated_at: new Date().toISOString() })
      .eq("owner_user_id", actor.userId).eq("id", block.id).eq("status", block.status).select("id").maybeSingle();
    if (result.error) return { ok: false, error: sanitizeSupabaseError(result.error) };
    return result.data ? { ok: true, value: undefined } : { ok: false, error: { code: "conflict" } };
  }

  async insertMeeting(actor: AuthenticatedActor, block: WorkBlockFields): Promise<RepositoryResult<DailyWorkBlock>> {
    const result = await this.supabase.from("daily_work_blocks")
      .insert({ ...blockValues(block), owner_user_id: actor.userId }).select().single();
    return result.error
      ? { ok: false, error: sanitizeSupabaseError(result.error) }
      : { ok: true, value: mapBlock(result.data) };
  }

  async listSelectedTasks(
    actor: AuthenticatedActor,
    input: Readonly<{ today: string; windowStartIso?: string; windowEndIso?: string }>,
  ): Promise<RepositoryResult<TodaySourceTask[]>> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.today)) {
      return { ok: false, error: { code: "unknown" } };
    }
    // Canonical day window for scheduled_start_at — prefers caller-provided ResolvedTimeContext.dayWindow
    // (server-TZ independent). Falls back to UTC midnight for legacy callers.
    let dayStartIso: string;
    let nextDayStartIso: string;
    if (input.windowStartIso && input.windowEndIso) {
      const s = new Date(input.windowStartIso).getTime();
      const e = new Date(input.windowEndIso).getTime();
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) {
        return { ok: false, error: { code: "unknown" } };
      }
      dayStartIso = new Date(s).toISOString();
      nextDayStartIso = new Date(e).toISOString();
    } else {
      const dayStart = new Date(`${input.today}T00:00:00.000Z`);
      if (Number.isNaN(dayStart.valueOf())) {
        return { ok: false, error: { code: "unknown" } };
      }
      const nextDayStart = new Date(dayStart);
      nextDayStart.setUTCDate(nextDayStart.getUTCDate() + 1);
      dayStartIso = dayStart.toISOString();
      nextDayStartIso = nextDayStart.toISOString();
    }

    const ancestorScope = await this.loadArchivedAncestorScope(actor);
    if (!ancestorScope.ok) return { ok: false, error: ancestorScope.error };

    const result = await excludeArchivedAncestry(
      this.supabase
        .from("tasks")
        .select(TASK_SELECT)
        .eq("owner_user_id", actor.userId)
        .is("archived_at", null),
      ancestorScope.value,
    )
      .or(
        `planned_for_date.eq.${input.today},due_date.eq.${input.today},and(scheduled_start_at.gte.${dayStartIso},scheduled_start_at.lt.${nextDayStartIso})`,
      )
      .order("updated_at", { ascending: false })
      .limit(240);

    if (result.error) return { ok: false, error: sanitizeSupabaseError(result.error) };
    return { ok: true, value: asRows(result.data).map(mapTask) };
  }

  async listPinnedSuggestions(
    actor: AuthenticatedActor,
    input: Readonly<{ limit: number }>,
  ): Promise<RepositoryResult<TodaySourceTask[]>> {
    const ancestorScope = await this.loadArchivedAncestorScope(actor);
    if (!ancestorScope.ok) return { ok: false, error: ancestorScope.error };

    const result = await excludeArchivedAncestry(
      this.supabase
        .from("tasks")
        .select(TASK_SELECT)
        .eq("owner_user_id", actor.userId)
        .is("archived_at", null),
      ancestorScope.value,
    )
      .not("focus_rank", "is", null)
      .in("status", ["todo", "in_progress"])
      .order("focus_rank", { ascending: true })
      .order("updated_at", { ascending: false })
      .limit(input.limit);

    if (result.error) return { ok: false, error: sanitizeSupabaseError(result.error) };
    return { ok: true, value: asRows(result.data).map(mapTask) };
  }

  async listInProgressSuggestions(
    actor: AuthenticatedActor,
    input: Readonly<{ limit: number }>,
  ): Promise<RepositoryResult<TodaySourceTask[]>> {
    const ancestorScope = await this.loadArchivedAncestorScope(actor);
    if (!ancestorScope.ok) return { ok: false, error: ancestorScope.error };

    const result = await excludeArchivedAncestry(
      this.supabase
        .from("tasks")
        .select(TASK_SELECT)
        .eq("owner_user_id", actor.userId)
        .is("archived_at", null),
      ancestorScope.value,
    )
      .eq("status", "in_progress")
      .order("updated_at", { ascending: false })
      .limit(input.limit);

    if (result.error) return { ok: false, error: sanitizeSupabaseError(result.error) };
    return { ok: true, value: asRows(result.data).map(mapTask) };
  }

  async getTodayTimerSnapshot(
    actor: AuthenticatedActor,
    input: Readonly<{ nowIso: string; windowStartIso: string; windowEndIso?: string; includeAttribution?: boolean }>,
  ): Promise<RepositoryResult<TodayTimerSnapshot>> {
    const columns = input.includeAttribution ? `${SESSION_SELECT}, work_block_id` : SESSION_SELECT;
    const trackedUntilIso = input.windowEndIso && input.windowEndIso < input.nowIso
      ? input.windowEndIso
      : input.nowIso;
    const overlaps = async () => {
      const pageSize = 500;
      const sessions = [];
      let afterId: string | null = null;
      for (;;) {
        let query = this.supabase.from("task_sessions").select(columns)
          .eq("owner_user_id", actor.userId).lt("started_at", trackedUntilIso)
          .or(`ended_at.is.null,ended_at.gt.${input.windowStartIso}`)
          .order("id").limit(pageSize);
        if (afterId) query = query.gt("id", afterId);
        const page = await query;
        if (page.error) return { ok: false as const, error: sanitizeSupabaseError(page.error) };
        const rows = asRows(page.data);
        sessions.push(...rows.map((row) => ({
          id: String(row.id),
          task_id: String(row.task_id),
          started_at: String(row.started_at),
          ended_at: asNullableString(row.ended_at),
          duration_seconds: typeof row.duration_seconds === "number" ? row.duration_seconds : null,
          work_block_id: asNullableString(row.work_block_id),
        })));
        if (rows.length < pageSize) return { ok: true as const, value: sessions };
        afterId = String(rows.at(-1)?.id);
      }
    };

    const [openResult, history] = await Promise.all([
      this.supabase.from("task_sessions").select(columns)
        .eq("owner_user_id", actor.userId).is("ended_at", null)
        .order("started_at", { ascending: false }).limit(1),
      overlaps(),
    ]);
    if (openResult.error) return { ok: false, error: sanitizeSupabaseError(openResult.error) };
    if (!history.ok) return history;

    const openSession = asRows(openResult.data)[0];
    const activeTimer: TodayActiveTimer | null = openSession
      ? {
          sessionId: String(openSession.id),
          taskId: String(openSession.task_id),
          startedAt: String(openSession.started_at),
          ...(input.includeAttribution ? { workBlockId: asNullableString(openSession.work_block_id) } : {}),
        }
      : null;

    const execution = partitionWorkBlockExecution(history.value, { startIso: input.windowStartIso, endIso: trackedUntilIso });
    return { ok: true, value: {
      activeTimer,
      trackedTodaySeconds: execution.trackedTodaySeconds,
      ...(input.includeAttribution ? { workBlockExecution: execution.byBlock } : {}),
    } };
  }
}
