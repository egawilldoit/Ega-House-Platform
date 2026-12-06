import type { ExpenseCategory, ExpenseNeedVsWant, ExpensePaymentMethod } from "@ega/domain/expenses";
import type { MoneyBudgetAllocations, MoneyCurrency, MoneyDirection, MoneyKind, MoneyPeriodInitialization, MoneyPeriodLifecycle, MoneyPurpose } from "@ega/domain/money";
import type { ObligationKind, ObligationState } from "@ega/domain/obligations";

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

export type MoneyMode = "periods" | "calendar";
export type MoneyRange = "3p" | "6p" | "30d" | "90d" | "ytd";
export type MoneyAnalyticsWindow = Readonly<{
  timezone: string;
  localToday: string;
  endDateExclusive: string;
}> & (
  | Readonly<{ mode: "periods"; range: "3p" | "6p" }>
  | Readonly<{
      mode: "calendar";
      range: "30d" | "90d" | "ytd";
      startDate: string;
      previousStartDate: string;
    }>
);

export type MoneyAnalyticsPeriodRow = Readonly<{
  id: string;
  startDate: string;
  endDate: string;
  activeDate: string;
  timezone: string;
  lifecycle: MoneyPeriodLifecycle;
  initialization: MoneyPeriodInitialization;
  openingMovementId: string | null;
}>;

export type MoneyDrilldownRow = Readonly<{
  id: string;
  bookingDate: string;
  kind: MoneyKind;
  direction: MoneyDirection;
  amountMinor: number;
  category: ExpenseCategory | null;
  itemLabel: string | null;
  merchant: string | null;
  needVsWant: ExpenseNeedVsWant | null;
  paymentMethod: ExpensePaymentMethod | null;
  purpose: MoneyPurpose | null;
  countsInDaily: boolean;
}>;

export type MoneyAnalyticsMovementRow = MoneyDrilldownRow & Readonly<{
  currency: MoneyCurrency;
  periodId: string | null;
  deletedAtIso: string | null;
}>;

export type MoneyAnalyticsBudgetPlanRow = Readonly<{
  id: string;
  periodId: string;
  allocations: MoneyBudgetAllocations;
  savingsTargetMinor: number | null;
  emergencyTargetMinor: number | null;
  coffeeWeeklySpendLimitMinor: number | null;
  coffeeWeeklyVisitLimit: number | null;
}>;

export type MoneyAnalyticsDayCloseRow = Readonly<{
  id: string;
  periodId: string;
  closeDate: string;
  snapshot: unknown;
}>;

export type MoneyAnalyticsCoffeeVisitRow = Readonly<{
  id: string;
  localDate: string;
  timezone: string;
  note: string | null;
}>;

export type MoneyAnalyticsCoffeeVisitLineRow = Readonly<{
  visitId: string;
  expenseId: string;
}>;

export type MoneyAnalyticsObligationRow = Readonly<{
  id: string;
  kind: ObligationKind;
  description: string;
  amountMinor: number;
  periodStart: string;
  periodEnd: string;
  dueDate: string | null;
  state: ObligationState;
  category: ExpenseCategory | null;
  purpose: MoneyPurpose | null;
  paymentExpenseId: string | null;
}>;

export type MoneyAnalyticsData = Readonly<{
  periods: readonly MoneyAnalyticsPeriodRow[];
  movements: readonly MoneyAnalyticsMovementRow[];
  budgetPlans: readonly MoneyAnalyticsBudgetPlanRow[];
  dayCloses: readonly MoneyAnalyticsDayCloseRow[];
  coffeeVisits: readonly MoneyAnalyticsCoffeeVisitRow[];
  coffeeVisitLines: readonly MoneyAnalyticsCoffeeVisitLineRow[];
  obligations: readonly MoneyAnalyticsObligationRow[];
  truncated: boolean;
}>;

export type MoneyDrilldownQuery =
  | Readonly<{ kind: "period"; periodId: string }>
  | Readonly<{ kind: "day"; localDate: string }>
  | Readonly<{ kind: "week"; weekStart: string }>
  | Readonly<{ kind: "category"; category: string }>
  | Readonly<{ kind: "merchant"; label: string }>;

export type MoneyDrilldownSliceQuery = Readonly<{
  window: MoneyAnalyticsWindow;
  drilldown: MoneyDrilldownQuery;
  limit?: number;
}>;

export type MoneyDrilldownSlice = Readonly<{
  rows: readonly MoneyDrilldownRow[];
  hasMore: boolean;
}>;

export const MONEY_DRILLDOWN_MAX_LIMIT = 500;

export interface MoneyAnalyticsRepository {
  listMoneyAnalyticsData(
    actor: AuthenticatedActor,
    window: MoneyAnalyticsWindow,
  ): Promise<RepositoryResult<MoneyAnalyticsData>>;
  listMoneyDrilldownSlice(
    actor: AuthenticatedActor,
    query: MoneyDrilldownSliceQuery,
  ): Promise<RepositoryResult<MoneyDrilldownSlice>>;
}
