import type { RepositoryResult } from "../shared/result";
import type { AuthenticatedActor } from "../auth/actor";

/**
 * Work analytics ports — the boundary between the pure single-pass report
 * builder (@ega/application/analytics/work-report) and persistence
 * (@ega/data-access/analytics). Report DTOs never carry raw session rows;
 * drilldowns are served on demand through `listWorkDrilldownSlice`.
 */

export type WorkRange = "7d" | "30d" | "90d" | "ytd";
export type WorkActorFilter = "owner" | "all";

/** Resolved local window for a report, plus the previous equal window. */
export type WorkLocalWindow = Readonly<{
  range: WorkRange;
  actor: WorkActorFilter;
  timezone: string;
  /** Owner-local "today" (YYYY-MM-DD) at `now`. */
  localToday: string;
  /** Inclusive local start date (YYYY-MM-DD). */
  startDate: string;
  /** Exclusive local end date (YYYY-MM-DD, the day after localToday). */
  endDateExclusive: string;
  startUtcIso: string;
  endUtcIso: string;
  previousStartDate: string;
  previousEndDateExclusive: string;
  previousStartUtcIso: string;
  previousEndUtcIso: string;
  /** Number of local days in the active window (= previous window length). */
  dayCount: number;
}>;

/** Owner-scoped query the repository must bound to [previousStart, end). */
export type WorkAnalyticsQuery = Readonly<{
  range: WorkRange;
  actor: WorkActorFilter;
  timezone: string;
  startUtcIso: string;
  endUtcIso: string;
  previousStartUtcIso: string;
  startDate: string;
  endDateExclusive: string;
  nowIso: string;
}>;

/** Normalized session row (adapter joins nothing; builder links by id). */
export type WorkSessionRow = Readonly<{
  id: string;
  taskId: string;
  workBlockId: string | null;
  startedAtIso: string;
  endedAtIso: string | null;
  actorKind: string;
}>;

export type WorkTaskRow = Readonly<{
  id: string;
  title: string | null;
  projectId: string | null;
  goalId: string | null;
  estimateMinutes: number | null;
  status: string;
  blockedReason: string | null;
  dueDate: string | null;
  createdAtIso: string;
  archivedAtIso: string | null;
}>;

export type WorkStatusEventRow = Readonly<{
  taskId: string | null;
  toStatus: string;
  occurredAtIso: string;
}>;

export type WorkBlockRow = Readonly<{
  id: string;
  localDate: string;
  kind: string;
  status: string;
  budgetMinutes: number;
}>;

export type WorkCheckinRow = Readonly<{
  localDate: string;
  overtimeMinutes: number | null;
  overtimeReason: string | null;
  personalMinutes: number | null;
}>;

export type WorkReferenceRow = Readonly<{
  id: string;
  label: string;
  /** Projects only: owning area id, used for area attribution fallback. */
  areaId?: string | null;
}>;

/** Everything the builder needs, nothing it does not. Bounded by the adapter. */
export type WorkAnalyticsData = Readonly<{
  sessions: readonly WorkSessionRow[];
  tasks: readonly WorkTaskRow[];
  /** Canonical done-transition events (`done` / `complete` / `completed`, per
   *  `task_status_is_done` / `isTaskCompletedStatus`) in [previousStart, end). */
  statusEvents: readonly WorkStatusEventRow[];
  /** `kind === "core"` blocks whose localDate is inside the active window. */
  workBlocks: readonly WorkBlockRow[];
  checkins: readonly WorkCheckinRow[];
  projects: readonly WorkReferenceRow[];
  goals: readonly WorkReferenceRow[];
  areas: readonly WorkReferenceRow[];
}>;

export type WorkDrilldownQuery =
  | Readonly<{ kind: "day"; localDate: string }>
  | Readonly<{ kind: "week"; weekStart: string }>
  | Readonly<{ kind: "heatmapCell"; dayOfWeek: number; hour: number }>
  | Readonly<{ kind: "project" | "goal" | "area"; id: string }>;

export type WorkDrilldownSliceQuery = Readonly<{
  window: WorkAnalyticsQuery;
  drilldown: WorkDrilldownQuery;
  /** Hard row cap for the returned slice (adapter clamps to 1..500). */
  limit: number;
}>;

/** Compact drilldown row — never the raw persisted row shape. */
export type WorkDrilldownRow = Readonly<{
  id: string;
  taskId: string;
  taskTitle: string | null;
  projectId: string | null;
  projectLabel: string | null;
  goalId: string | null;
  goalLabel: string | null;
  startedAtIso: string;
  endedAtIso: string | null;
  /** Effective seconds inside the active window (open sessions end at now). */
  durationSeconds: number;
  actorKind: string;
}>;

export type WorkDrilldownSlice = Readonly<{
  rows: readonly WorkDrilldownRow[];
  hasMore: boolean;
  limit: number;
}>;

export type WorkAnalyticsRepository = Readonly<{
  listWorkAnalyticsData(
    actor: AuthenticatedActor,
    query: WorkAnalyticsQuery,
  ): Promise<RepositoryResult<WorkAnalyticsData>>;
  listWorkDrilldownSlice(
    actor: AuthenticatedActor,
    query: WorkDrilldownSliceQuery,
  ): Promise<RepositoryResult<WorkDrilldownSlice>>;
}>;

export const WORK_DRILLDOWN_MAX_LIMIT = 500;
export const WORK_ANALYTICS_DEFAULT_LIMIT = 5000;
