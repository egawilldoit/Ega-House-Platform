import { excludeArchivedAncestry, loadArchivedAncestorScope } from "@ega/data-access";

import { createClient } from "@/lib/supabase/server";
import {
  isMissingSupabaseColumn,
  isMissingTasksArchivedAtColumn,
  isMissingTasksBlockedReasonColumn,
  isMissingTasksCompletedAtColumn,
} from "@/lib/supabase-error";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

export type NormalizedTaskRow = {
  id: string;
  title: string;
  description: string | null;
  blocked_reason: string | null;
  status: string;
  priority: string;
  start_date: string | null;
  due_date: string | null;
  estimate_minutes: number | null;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  calendar_sync_enabled: boolean;
  calendar_reminder_minutes: number;
  calendar_event_id?: string | null;
  updated_at: string;
  completed_at: string | null;
  project_id: string;
  goal_id: string | null;
  focus_rank: number | null;
  board_rank: string | null;
  planned_for_date: string | null;
  created_at?: string | null;
  archived_at: string | null;
  archived_by: string | null;
  projects: { name: string; slug?: string | null } | null;
  goals: { title: string } | null;
};

export type TaskPlanningReadMode = "selected" | "pinned" | "inProgress";

type RawTaskRow = Partial<NormalizedTaskRow> & {
  id: string;
  title: string;
  status: string;
  priority: string;
  updated_at: string;
  project_id: string;
};

type TaskReadQueryResult = {
  data: unknown[] | null;
  error: {
    code?: string | null;
    message: string;
    details?: string | null;
    hint?: string | null;
  } | null;
};

export type TaskReadQuery = PromiseLike<TaskReadQueryResult> & {
  eq(column: string, value: unknown): TaskReadQuery;
  neq(column: string, value: unknown): TaskReadQuery;
  in(column: string, values: unknown[]): TaskReadQuery;
  gte(column: string, value: unknown): TaskReadQuery;
  lte(column: string, value: unknown): TaskReadQuery;
  is(column: string, value: null): TaskReadQuery;
  not(column: string, operator: string, value: unknown): TaskReadQuery;
  or(filters: string): TaskReadQuery;
  order(column: string, options?: { ascending?: boolean }): TaskReadQuery;
  limit(count: number): TaskReadQuery;
  range(from: number, to: number): TaskReadQuery;
  lt(column: string, value: unknown): TaskReadQuery;
  ilike(column: string, pattern: string): TaskReadQuery;
};

type TaskReadSelectVariant = {
  startDate: boolean;
  blockedReason: boolean;
  completedAt: boolean;
  archive: boolean;
  calendar: boolean;
  boardRank: boolean;
};

const MODERN_TASK_SELECT_VARIANT: TaskReadSelectVariant = {
  startDate: true,
  blockedReason: true,
  completedAt: true,
  archive: true,
  calendar: true,
  boardRank: true,
};

const TASK_BASE_SELECT_COLUMNS = [
  "id",
  "title",
  "description",
  "status",
  "priority",
  "start_date",
  "due_date",
  "scheduled_start_at",
  "scheduled_end_at",
  "calendar_sync_enabled",
  "calendar_reminder_minutes",
  "estimate_minutes",
  "updated_at",
  "project_id",
  "goal_id",
  "focus_rank",
  "planned_for_date",
  "created_at",
];

async function resolveSupabaseClient(supabase?: SupabaseServerClient) {
  if (supabase) {
    return supabase;
  }

  return createClient();
}

function isMissingTasksArchivedByColumn(
  error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null | undefined,
) {
  return isMissingSupabaseColumn(error, "public.tasks", "archived_by");
}

function isMissingTasksCalendarColumn(
  error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null | undefined,
) {
  return (
    isMissingSupabaseColumn(error, "public.tasks", "calendar_sync_enabled") ||
    isMissingSupabaseColumn(error, "public.tasks", "calendar_reminder_minutes") ||
    isMissingSupabaseColumn(error, "public.tasks", "calendar_event_id")
  );
}

function getTaskSelect(variant: TaskReadSelectVariant) {
  return [
    ...TASK_BASE_SELECT_COLUMNS.slice(0, 5),
    ...(variant.startDate ? TASK_BASE_SELECT_COLUMNS.slice(5, 6) : []),
    ...TASK_BASE_SELECT_COLUMNS.slice(6, 8),
    ...(variant.calendar ? [...TASK_BASE_SELECT_COLUMNS.slice(8, 10), "calendar_event_id"] : []),
    ...TASK_BASE_SELECT_COLUMNS.slice(10, 11),
    ...(variant.blockedReason ? ["blocked_reason"] : []),
    ...TASK_BASE_SELECT_COLUMNS.slice(11),
    ...(variant.completedAt ? ["completed_at"] : []),
    ...(variant.archive ? ["archived_at", "archived_by"] : []),
    ...(variant.boardRank ? ["board_rank"] : []),
    "projects(name, slug)",
    "goals(title)",
  ].join(", ");
}

function getFallbackSelectVariant(
  error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null } | null,
  current: TaskReadSelectVariant,
) {
  if (current.startDate && isMissingSupabaseColumn(error, "public.tasks", "start_date")) {
    return { ...current, startDate: false };
  }

  if (current.blockedReason && isMissingTasksBlockedReasonColumn(error)) {
    return { ...current, blockedReason: false };
  }

  if (current.completedAt && isMissingTasksCompletedAtColumn(error)) {
    return { ...current, completedAt: false };
  }

  if (
    current.archive &&
    (isMissingTasksArchivedAtColumn(error) || isMissingTasksArchivedByColumn(error))
  ) {
    return { ...current, archive: false };
  }

  if (current.calendar && isMissingTasksCalendarColumn(error)) {
    return { ...current, calendar: false };
  }

  if (current.boardRank && isMissingSupabaseColumn(error, "public.tasks", "board_rank")) {
    return { ...current, boardRank: false };
  }

  return null;
}

function withVariantFallbacks(row: RawTaskRow, variant: TaskReadSelectVariant): RawTaskRow {
  return {
    ...row,
    start_date: variant.startDate ? row.start_date ?? null : null,
    blocked_reason: variant.blockedReason ? row.blocked_reason ?? null : null,
    completed_at: variant.completedAt ? row.completed_at ?? null : null,
    archived_at: variant.archive ? row.archived_at ?? null : null,
    archived_by: variant.archive ? row.archived_by ?? null : null,
    board_rank: variant.boardRank ? row.board_rank ?? null : null,
  };
}

export function normalizeTaskRow(row: RawTaskRow): NormalizedTaskRow {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? null,
    blocked_reason: row.blocked_reason ?? null,
    status: row.status,
    priority: row.priority,
    start_date: row.start_date ?? null,
    due_date: row.due_date ?? null,
    estimate_minutes: row.estimate_minutes ?? null,
    scheduled_start_at: row.scheduled_start_at ?? null,
    scheduled_end_at: row.scheduled_end_at ?? null,
    calendar_sync_enabled: row.calendar_sync_enabled ?? false,
    calendar_reminder_minutes: row.calendar_reminder_minutes ?? 10,
    calendar_event_id: row.calendar_event_id ?? null,
    updated_at: row.updated_at,
    completed_at: row.completed_at ?? null,
    project_id: row.project_id,
    goal_id: row.goal_id ?? null,
    focus_rank: row.focus_rank ?? null,
    board_rank: row.board_rank ?? null,
    planned_for_date: row.planned_for_date ?? null,
    created_at: row.created_at ?? null,
    archived_at: row.archived_at ?? null,
    archived_by: row.archived_by ?? null,
    projects: row.projects ?? null,
    goals: row.goals ?? null,
  };
}

export async function getTaskForOwner(
  taskId: string,
  options?: { supabase?: SupabaseServerClient },
): Promise<{ data: NormalizedTaskRow | null; errorMessage: string | null }> {
  const normalizedTaskId = taskId.trim();

  if (!normalizedTaskId) {
    return { data: null, errorMessage: "Task is required." };
  }

  const supabase = await resolveSupabaseClient(options?.supabase);
  let variant = MODERN_TASK_SELECT_VARIANT;

  for (;;) {
    const { data, error } = await supabase
      .from("tasks")
      .select(getTaskSelect(variant))
      .eq("id", normalizedTaskId)
      .maybeSingle();

    if (!error) {
      return {
        data: data
          ? normalizeTaskRow(withVariantFallbacks(data as unknown as RawTaskRow, variant))
          : null,
        errorMessage: null,
      };
    }

    const fallbackVariant = getFallbackSelectVariant(error, variant);
    if (!fallbackVariant) {
      return { data: null, errorMessage: error.message };
    }

    variant = fallbackVariant;
  }
}

/** Bounded page size for list reads; the loop stops at the hard row ceiling. */
export const TASK_READ_PAGE_SIZE = 500;
export const TASK_READ_MAX_ROWS = 5000;

export type TaskWorkspaceScope = "active" | "completed" | "archived";
export type TaskArchivedAncestry = Parameters<typeof excludeArchivedAncestry>[1];

const COMPLETED_STATUSES = ["done", "complete", "completed"];
const TERMINAL_STATUSES = [...COMPLETED_STATUSES, "canceled", "cancelled"];

function applyTaskWorkspaceScope(
  query: TaskReadQuery,
  scope: TaskWorkspaceScope,
  ancestry: TaskArchivedAncestry,
) {
  if (scope === "archived") {
    const predicates = ["archived_at.not.is.null"];
    if (ancestry.projectIds.length) predicates.push(`project_id.in.(${ancestry.projectIds.join(",")})`);
    if (ancestry.goalIds.length) predicates.push(`goal_id.in.(${ancestry.goalIds.join(",")})`);
    return query.or(predicates.join(","));
  }
  const openAncestry = excludeArchivedAncestry(query.is("archived_at", null), ancestry);
  return scope === "completed"
    ? openAncestry.in("status", COMPLETED_STATUSES)
    : openAncestry.not("status", "in", `(${TERMINAL_STATUSES.join(",")})`);
}

export function applyTaskWorkspaceStatus(query: TaskReadQuery, status: string) {
  return status === "done" ? query.in("status", COMPLETED_STATUSES) : query.eq("status", status);
}

type TaskReadRowResult = {
  data: unknown[] | null;
  error: { code?: string | null; message: string; details?: string | null; hint?: string | null } | null;
};

function applyArchiveFilter(
  query: TaskReadQuery,
  archiveFilter: "active" | "archived" | "all",
  variant: TaskReadSelectVariant,
  archivedAncestry: { projectIds: string[]; goalIds: string[] },
) {
  if (!variant.archive) return query;
  if (archiveFilter === "active") {
    // Active lists hide work whose project or goal is archived, without
    // touching the child's own archive state.
    return excludeArchivedAncestry(
      query.is("archived_at", null),
      archivedAncestry,
    );
  }
  if (archiveFilter === "archived") return query.not("archived_at", "is", null);
  return query;
}

/**
 * Load every page up to the hard ceiling instead of relying on PostgREST's
 * implicit first-page cap. Display ordering still belongs to the application
 * read model; each page is ordered deterministically for stable pagination.
 */
export async function getActiveTasksForOwner(options?: {
  supabase?: SupabaseServerClient;
  workspace?: { scope: TaskWorkspaceScope; ancestry: TaskArchivedAncestry };
  includeArchived?: boolean;
  archiveFilter?: "active" | "archived" | "all";
  applyQuery?: (query: TaskReadQuery) => TaskReadQuery;
  orderByUpdatedAt?: boolean;
  offset?: number;
}): Promise<{ data: NormalizedTaskRow[]; errorMessage: string | null }> {
  const supabase = await resolveSupabaseClient(options?.supabase);
  let variant = MODERN_TASK_SELECT_VARIANT;
  const archiveFilter = options?.archiveFilter ?? (options?.includeArchived ? "all" : "active");

  // Active lists, Today and pickers must not surface work that belongs to an
  // archived project or goal. Loaded once per call, not once per select
  // fallback attempt.
  const ancestorScope =
    !options?.workspace && archiveFilter === "active" ? await loadArchivedAncestorScope(supabase) : null;

  if (ancestorScope && !ancestorScope.ok) {
    return { data: [], errorMessage: "Unable to load active tasks right now." };
  }

  const activeAncestry = ancestorScope?.ok
    ? ancestorScope.value
    : { projectIds: [], goalIds: [] };

  for (;;) {
    if (!variant.archive && archiveFilter === "archived") {
      return { data: [], errorMessage: null };
    }

    const rows: unknown[] = [];
    let failedError: TaskReadRowResult["error"] = null;

    const offset = options?.offset ?? 0;
    const end = offset + TASK_READ_MAX_ROWS;
    for (let from = offset; from < end; from += TASK_READ_PAGE_SIZE) {
      const to = Math.min(from + TASK_READ_PAGE_SIZE, end) - 1;
      let query = supabase.from("tasks").select(getTaskSelect(variant)) as unknown as TaskReadQuery;
      query = options?.workspace
        ? applyTaskWorkspaceScope(query, options.workspace.scope, options.workspace.ancestry)
        : applyArchiveFilter(query, archiveFilter, variant, activeAncestry);

      if (options?.applyQuery) {
        query = options.applyQuery(query);
      }

      if (options?.orderByUpdatedAt !== false) {
        query = query.order("updated_at", { ascending: false });
      }
      // Deterministic paging tie-breaker. Lightweight test adapters may return
      // a chain without these optional builder methods; degrade to `limit`.
      const canOrderAgain =
        typeof (query as { order?: unknown }).order === "function";
      if (canOrderAgain) query = query.order("id", { ascending: true });
      const canRange = typeof (query as { range?: unknown }).range === "function";
      if (canRange) query = query.range(from, to);

      const page = (await query) as unknown as TaskReadRowResult;
      if (page.error) {
        failedError = page.error;
        break;
      }

      const data = page.data ?? [];
      rows.push(...data);
      if (data.length < TASK_READ_PAGE_SIZE) break;
    }

    if (!failedError) {
      return {
        data: rows.map((row) =>
          normalizeTaskRow(withVariantFallbacks(row as unknown as RawTaskRow, variant)),
        ),
        errorMessage: null,
      };
    }

    const fallbackVariant = getFallbackSelectVariant(failedError, variant);
    if (!fallbackVariant) {
      return { data: [], errorMessage: failedError.message };
    }

    variant = fallbackVariant;
  }
}

/**
 * Exact owner-scoped count for the same archive/query predicates. Returns null
 * when the projection cannot count (missing column), so the caller can fall
 * back to the loaded count instead of inventing a total.
 */
export async function getTaskCountForOwner(options?: {
  supabase?: SupabaseServerClient;
  workspace?: { scope: TaskWorkspaceScope; ancestry: TaskArchivedAncestry };
  includeArchived?: boolean;
  archiveFilter?: "active" | "archived" | "all";
  applyQuery?: (query: TaskReadQuery) => TaskReadQuery;
}): Promise<{ count: number | null; errorMessage: string | null }> {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const archiveFilter = options?.archiveFilter ?? (options?.includeArchived ? "all" : "active");
  const variant = MODERN_TASK_SELECT_VARIANT;

  // Counts must agree with the active list, so the same ancestry rule applies.
  const ancestorScope =
    !options?.workspace && archiveFilter === "active" ? await loadArchivedAncestorScope(supabase) : null;
  if (ancestorScope && !ancestorScope.ok) {
    return { count: null, errorMessage: "Unable to load active tasks right now." };
  }
  const activeAncestry = ancestorScope?.ok
    ? ancestorScope.value
    : { projectIds: [], goalIds: [] };

  let query = supabase
    .from("tasks")
    .select("id", { count: "exact", head: true }) as unknown as TaskReadQuery;
  query = options?.workspace
        ? applyTaskWorkspaceScope(query, options.workspace.scope, options.workspace.ancestry)
        : applyArchiveFilter(query, archiveFilter, variant, activeAncestry);
  if (options?.applyQuery) query = options.applyQuery(query);

  const result = (await query) as unknown as {
    count: number | null;
    error: { message: string } | null;
  };
  if (result.error) {
    return { count: null, errorMessage: result.error.message };
  }
  return { count: result.count ?? 0, errorMessage: null };
}

export function getTasksForTodayPlanning(options: {
  supabase: SupabaseServerClient;
  mode: TaskPlanningReadMode;
  today: string;
}) {
  const { mode, today } = options;

  if (mode === "selected") {
    return getTodaySelectedTaskRows({ supabase: options.supabase, today });
  }

  if (mode === "pinned") {
    return getTodayPinnedSuggestionRows({ supabase: options.supabase });
  }

  return getTodayInProgressSuggestionRows({ supabase: options.supabase });
}

export function getTodaySelectedTaskRows(options: {
  supabase: SupabaseServerClient;
  today: string;
}) {
  const dayStart = new Date(`${options.today}T00:00:00`);
  const nextDayStart = new Date(dayStart);
  nextDayStart.setDate(nextDayStart.getDate() + 1);

  const dayStartIso = dayStart.toISOString();
  const nextDayStartIso = nextDayStart.toISOString();

  return getActiveTasksForOwner({
    supabase: options.supabase,
    orderByUpdatedAt: false,
    applyQuery(query) {
      return query
        .or(
          `planned_for_date.eq.${options.today},due_date.eq.${options.today},and(scheduled_start_at.gte.${dayStartIso},scheduled_start_at.lt.${nextDayStartIso})`,
        )
        .order("updated_at", { ascending: false })
        .limit(240);
    },
  });
}

export function getTodayPinnedSuggestionRows(options: {
  supabase: SupabaseServerClient;
}) {
  return getActiveTasksForOwner({
    supabase: options.supabase,
    orderByUpdatedAt: false,
    applyQuery(query) {
      return query
        .not("focus_rank", "is", null)
        .neq("status", "done")
        .order("focus_rank", { ascending: true })
        .order("updated_at", { ascending: false })
        .limit(80);
    },
  });
}

export function getTodayInProgressSuggestionRows(options: {
  supabase: SupabaseServerClient;
}) {
  return getActiveTasksForOwner({
    supabase: options.supabase,
    orderByUpdatedAt: false,
    applyQuery(query) {
      return query
        .eq("status", "in_progress")
        .order("updated_at", { ascending: false })
        .limit(80);
    },
  });
}

export function getStartupBlockedTasks(options: {
  supabase: SupabaseServerClient;
  limit?: number;
}) {
  return getActiveTasksForOwner({
    supabase: options.supabase,
    orderByUpdatedAt: false,
    applyQuery: (query) => query
      .eq("status", "blocked")
      .order("updated_at", { ascending: false })
      .limit(options.limit ?? 8),
  });
}

export function getStartupFocusCandidates(options: {
  supabase: SupabaseServerClient;
  limit?: number;
}) {
  return getActiveTasksForOwner({
    supabase: options.supabase,
    orderByUpdatedAt: false,
    applyQuery: (query) => query
      .not("focus_rank", "is", null)
      .neq("status", "done")
      .order("focus_rank", { ascending: true })
      .order("updated_at", { ascending: false })
      .limit(options.limit ?? 8),
  });
}

export function getStartupDueSoonTasks(options: {
  supabase: SupabaseServerClient;
  today: string;
  dueSoonEndDate: string;
  limit?: number;
}) {
  return getActiveTasksForOwner({
    supabase: options.supabase,
    orderByUpdatedAt: false,
    applyQuery: (query) => query
      .neq("status", "done")
      .gte("due_date", options.today)
      .lte("due_date", options.dueSoonEndDate)
      .order("due_date", { ascending: true })
      .order("updated_at", { ascending: false })
      .limit(options.limit ?? 8),
  });
}

export function getReviewBlockedTasks(options: {
  supabase: SupabaseServerClient;
  ownerUserId?: string;
  limit?: number;
}) {
  return getActiveTasksForOwner({
    supabase: options.supabase,
    orderByUpdatedAt: false,
    applyQuery(query) {
      let scopedQuery = query;
      if (options.ownerUserId) {
        scopedQuery = scopedQuery.eq("owner_user_id", options.ownerUserId);
      }

      return scopedQuery
        .eq("status", "blocked")
        .order("updated_at", { ascending: false })
        .limit(options.limit ?? 6);
    },
  });
}

export function getTasksForReview(options: {
  supabase: SupabaseServerClient;
  ownerUserId?: string;
  limit?: number;
}) {
  return getReviewBlockedTasks(options);
}

export function getFocusQueueTaskRows(options: {
  supabase: SupabaseServerClient;
  limit?: number;
}) {
  return getActiveTasksForOwner({
    supabase: options.supabase,
    orderByUpdatedAt: false,
    applyQuery: (query) => query
      .not("focus_rank", "is", null)
      .order("focus_rank", { ascending: true })
      .order("updated_at", { ascending: false })
      .limit(options.limit ?? 8),
  });
}

/* ── Home dashboard aggregates ───────────────────────────────────────────── */

/**
 * Compact task projection for Home deadline/My-tasks previews.
 *
 * Previews are bounded, but every group also carries an exact `count` from the
 * same filtered scope, so Home never treats the preview length as the total.
 */
export type HomeTaskPreviewRow = {
  id: string;
  title: string;
  status: string;
  priority: string;
  due_date: string | null;
  completed_at: string | null;
  project_id: string;
  projects: { name: string; slug: string | null } | null;
};

export type HomeTaskPreviewGroup = {
  rows: HomeTaskPreviewRow[];
  /** Exact count for the whole filtered group, before the preview limit. */
  count: number;
};

export type HomeTaskPreviewResult =
  | { data: HomeTaskPreviewGroup; errorMessage: null }
  | { data: null; errorMessage: string };

type TaskPreviewQueryResult = {
  data: unknown[] | null;
  count: number | null;
  error: { message: string } | null;
};

type TaskPreviewQuery = PromiseLike<TaskPreviewQueryResult> & {
  eq(column: string, value: unknown): TaskPreviewQuery;
  neq(column: string, value: unknown): TaskPreviewQuery;
  gte(column: string, value: unknown): TaskPreviewQuery;
  lt(column: string, value: unknown): TaskPreviewQuery;
  lte(column: string, value: unknown): TaskPreviewQuery;
  is(column: string, value: null): TaskPreviewQuery;
  in(column: string, values: unknown[]): TaskPreviewQuery;
  or(filters: string): TaskPreviewQuery;
  order(
    column: string,
    options?: { ascending?: boolean; nullsFirst?: boolean },
  ): TaskPreviewQuery;
  limit(count: number): TaskPreviewQuery;
};

const HOME_TASK_PREVIEW_SELECT =
  "id, title, status, priority, due_date, completed_at, project_id, projects(name, slug)";

function normalizeHomeTaskPreviewRow(row: unknown): HomeTaskPreviewRow {
  const record = row as Partial<HomeTaskPreviewRow> & {
    projects?: { name?: string | null; slug?: string | null } | null;
  };

  return {
    id: String(record.id ?? ""),
    title: String(record.title ?? ""),
    status: String(record.status ?? ""),
    priority: String(record.priority ?? "medium"),
    due_date: record.due_date ? String(record.due_date) : null,
    completed_at: record.completed_at ? String(record.completed_at) : null,
    project_id: String(record.project_id ?? ""),
    projects: record.projects?.name
      ? { name: record.projects.name, slug: record.projects.slug ?? null }
      : null,
  };
}

async function runHomeTaskPreviewQuery(options: {
  supabase: SupabaseServerClient;
  ownerUserId: string;
  build: (query: TaskPreviewQuery) => TaskPreviewQuery;
  order: "due_asc" | "completed_desc";
  limit: number;
}): Promise<HomeTaskPreviewResult> {
  let query = options.supabase
    .from("tasks")
    .select(HOME_TASK_PREVIEW_SELECT, { count: "exact" }) as unknown as TaskPreviewQuery;

  query = query.eq("owner_user_id", options.ownerUserId);
  query = options.build(query);

  if (options.order === "due_asc") {
    query = query
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("updated_at", { ascending: false });
  } else {
    query = query
      .order("completed_at", { ascending: false, nullsFirst: false })
      .order("updated_at", { ascending: false });
  }

  const { data, count, error } = await query.limit(options.limit);

  if (error) {
    return { data: null, errorMessage: "Unable to load task previews right now." };
  }

  return {
    data: {
      rows: (data ?? []).map(normalizeHomeTaskPreviewRow),
      count: count ?? 0,
    },
    errorMessage: null,
  };
}

/** Exact count of open (not done) tasks in the active/not-archived scope. */
export async function getOpenTaskCount(options: {
  ownerUserId: string;
  supabase?: SupabaseServerClient;
}): Promise<{ count: number | null; errorMessage: string | null }> {
  const supabase = await resolveSupabaseClient(options.supabase);
  const { count, error } = await supabase
    .from("tasks")
    .select("id", { count: "exact", head: true })
    .eq("owner_user_id", options.ownerUserId)
    .neq("status", "done")
    .is("archived_at", null);

  if (error) {
    return { count: null, errorMessage: "Unable to load the open task count right now." };
  }

  return { count: count ?? 0, errorMessage: null };
}

/**
 * Open tasks due inside an inclusive date-only window.
 *
 * A window where `dueFrom > dueTo` (for example Sunday for the post-tomorrow
 * remainder of the week) is a verified empty bucket, not a failure.
 */
export async function getHomeDeadlinePreview(options: {
  ownerUserId: string;
  dueFrom: string;
  dueTo: string;
  limit: number;
  supabase?: SupabaseServerClient;
}): Promise<HomeTaskPreviewResult> {
  if (options.dueFrom > options.dueTo) {
    return { data: { rows: [], count: 0 }, errorMessage: null };
  }

  const supabase = await resolveSupabaseClient(options.supabase);

  return runHomeTaskPreviewQuery({
    supabase,
    ownerUserId: options.ownerUserId,
    order: "due_asc",
    limit: options.limit,
    build: (query) =>
      query
        .neq("status", "done")
        .is("archived_at", null)
        .gte("due_date", options.dueFrom)
        .lte("due_date", options.dueTo),
  });
}

/** Open, not-archived tasks that are not overdue (missing due date included). */
export async function getHomeUpcomingTaskPreview(options: {
  ownerUserId: string;
  today: string;
  limit: number;
  supabase?: SupabaseServerClient;
}): Promise<HomeTaskPreviewResult> {
  const supabase = await resolveSupabaseClient(options.supabase);

  return runHomeTaskPreviewQuery({
    supabase,
    ownerUserId: options.ownerUserId,
    order: "due_asc",
    limit: options.limit,
    build: (query) =>
      query
        .neq("status", "done")
        .is("archived_at", null)
        .or(`due_date.is.null,due_date.gte.${options.today}`),
  });
}

/** Open, not-archived tasks with a due date before today. */
export async function getHomeOverdueTaskPreview(options: {
  ownerUserId: string;
  today: string;
  limit: number;
  supabase?: SupabaseServerClient;
}): Promise<HomeTaskPreviewResult> {
  const supabase = await resolveSupabaseClient(options.supabase);

  return runHomeTaskPreviewQuery({
    supabase,
    ownerUserId: options.ownerUserId,
    order: "due_asc",
    limit: options.limit,
    build: (query) =>
      query.neq("status", "done").is("archived_at", null).lt("due_date", options.today),
  });
}

/**
 * Completed tasks, newest completion first. Archived completed tasks stay in
 * scope so historical totals survive archiving.
 */
export async function getHomeCompletedTaskPreview(options: {
  ownerUserId: string;
  limit: number;
  supabase?: SupabaseServerClient;
}): Promise<HomeTaskPreviewResult> {
  const supabase = await resolveSupabaseClient(options.supabase);

  return runHomeTaskPreviewQuery({
    supabase,
    ownerUserId: options.ownerUserId,
    order: "completed_desc",
    limit: options.limit,
    build: (query) => query.eq("status", "done"),
  });
}

/**
 * Active-project scope counts for Home.
 *
 * "Active projects" is the same non-archived scope as `/tasks/projects?view=active`.
 * "At risk" is derived from the canonical Goal health signal (`at_risk` /
 * `off_track`): a project is at risk when at least one of its goals carries an
 * at-risk health value. It is never a fabricated per-project score.
 */
export async function getProjectDashboardCounts(options: {
  ownerUserId: string;
  supabase?: SupabaseServerClient;
}): Promise<{
  data: { activeCount: number; atRiskCount: number } | null;
  errorMessage: string | null;
}> {
  const supabase = await resolveSupabaseClient(options.supabase);
  const [projectsResult, atRiskGoalsResult] = await Promise.all([
    supabase
      .from("projects")
      .select("id, status", { count: "exact" })
      .eq("owner_user_id", options.ownerUserId)
      .neq("status", "archived"),
    supabase
      .from("goals")
      .select("project_id")
      .eq("owner_user_id", options.ownerUserId)
      .in("health", ["at_risk", "off_track"]),
  ]);

  if (projectsResult.error || atRiskGoalsResult.error) {
    return { data: null, errorMessage: "Unable to load project counts right now." };
  }

  const activeProjectIds = new Set((projectsResult.data ?? []).map((project) => project.id));
  const atRiskProjectIds = new Set(
    (atRiskGoalsResult.data ?? [])
      .map((goal) => goal.project_id)
      .filter((projectId): projectId is string => Boolean(projectId) && activeProjectIds.has(projectId)),
  );

  return {
    data: {
      activeCount: projectsResult.count ?? activeProjectIds.size,
      atRiskCount: atRiskProjectIds.size,
    },
    errorMessage: null,
  };
}
