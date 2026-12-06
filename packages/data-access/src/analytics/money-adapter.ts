import type { AuthenticatedActor, RepositoryResult } from "@ega/application";
import { filterMoneyDrilldownRows } from "@ega/application/analytics/money-report";
import type {
  MoneyAnalyticsBudgetPlanRow,
  MoneyAnalyticsCoffeeVisitLineRow,
  MoneyAnalyticsCoffeeVisitRow,
  MoneyAnalyticsData,
  MoneyAnalyticsMovementRow,
  MoneyAnalyticsObligationRow,
  MoneyAnalyticsPeriodRow,
  MoneyAnalyticsRepository,
  MoneyAnalyticsWindow,
  MoneyDrilldownSlice,
  MoneyDrilldownSliceQuery,
} from "@ega/application/analytics/ports";
import { isExpenseCategory } from "@ega/domain/expenses";
import type { MoneyBudgetAllocations } from "@ega/domain/money";
import { addDaysToIsoDate } from "@ega/domain/time-context";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { sanitizeSupabaseError } from "../supabase/errors";

export const MONEY_MOVEMENT_LIMIT = 5000;
export const MONEY_DRILLDOWN_FETCH_LIMIT = 2000;
const PERIOD_LIMIT = 1000;
const SUPPORTING_ROW_LIMIT = 5000;

const PERIOD_COLUMNS = "id, start_date, end_date, active_date, timezone, lifecycle, initialization, opening_movement_id";
const MOVEMENT_COLUMNS = "id, kind, direction, booking_date, amount_minor, currency, category, item_label, merchant, need_vs_want, payment_method, purpose, counts_in_daily, period_id, deleted_at";
const PLAN_COLUMNS = "id, period_id, allocations, savings_target_minor, emergency_target_minor, coffee_weekly_spend_limit_minor, coffee_weekly_visit_limit";
const CLOSE_COLUMNS = "id, period_id, close_date, snapshot";
const VISIT_COLUMNS = "id, local_date, timezone, note";
const VISIT_LINE_COLUMNS = "visit_id, expense_id";
const OBLIGATION_COLUMNS = "id, kind, description, amount_minor, period_start, period_end, due_date, state, category, purpose, payment_expense_id";

type DbPeriod = Pick<MoneyAnalyticsPeriodRow, "id" | "timezone" | "lifecycle" | "initialization"> & {
  start_date: string;
  end_date: string;
  active_date: string;
  opening_movement_id: string | null;
};

type DbMovement = Pick<MoneyAnalyticsMovementRow, "id" | "kind" | "direction" | "currency" | "category" | "merchant" | "purpose"> & {
  booking_date: string;
  amount_minor: number;
  item_label: string | null;
  need_vs_want: MoneyAnalyticsMovementRow["needVsWant"];
  payment_method: MoneyAnalyticsMovementRow["paymentMethod"];
  counts_in_daily: boolean;
  period_id: string | null;
  deleted_at: string | null;
};

type DbPlan = {
  id: string;
  period_id: string;
  allocations: unknown;
  savings_target_minor: number | null;
  emergency_target_minor: number | null;
  coffee_weekly_spend_limit_minor: number | null;
  coffee_weekly_visit_limit: number | null;
};

type DbClose = { id: string; period_id: string; close_date: string; snapshot: unknown };
type DbVisit = Pick<MoneyAnalyticsCoffeeVisitRow, "id" | "timezone" | "note"> & { local_date: string };
type DbVisitLine = { visit_id: string; expense_id: string };
type DbObligation = Pick<MoneyAnalyticsObligationRow, "id" | "kind" | "description" | "state" | "category" | "purpose"> & {
  amount_minor: number;
  period_start: string;
  period_end: string;
  due_date: string | null;
  payment_expense_id: string | null;
};

function periodRow(row: DbPeriod): MoneyAnalyticsPeriodRow {
  return {
    id: row.id,
    startDate: row.start_date,
    endDate: row.end_date,
    activeDate: row.active_date,
    timezone: row.timezone,
    lifecycle: row.lifecycle,
    initialization: row.initialization,
    openingMovementId: row.opening_movement_id,
  };
}

function movementRow(row: DbMovement): MoneyAnalyticsMovementRow {
  return {
    id: row.id,
    kind: row.kind,
    direction: row.direction,
    bookingDate: row.booking_date,
    amountMinor: row.amount_minor,
    currency: row.currency,
    category: row.category,
    itemLabel: row.item_label,
    merchant: row.merchant,
    needVsWant: row.need_vs_want,
    paymentMethod: row.payment_method,
    purpose: row.purpose,
    countsInDaily: row.counts_in_daily,
    periodId: row.period_id,
    deletedAtIso: row.deleted_at,
  };
}

function budgetPlanRow(row: DbPlan): MoneyAnalyticsBudgetPlanRow {
  const allocations: MoneyBudgetAllocations = {};
  if (row.allocations && typeof row.allocations === "object" && !Array.isArray(row.allocations)) {
    for (const [category, amount] of Object.entries(row.allocations)) {
      if (isExpenseCategory(category) && typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0) {
        allocations[category] = amount;
      }
    }
  }
  return {
    id: row.id,
    periodId: row.period_id,
    allocations,
    savingsTargetMinor: row.savings_target_minor,
    emergencyTargetMinor: row.emergency_target_minor,
    coffeeWeeklySpendLimitMinor: row.coffee_weekly_spend_limit_minor,
    coffeeWeeklyVisitLimit: row.coffee_weekly_visit_limit,
  };
}

function obligationRow(row: DbObligation): MoneyAnalyticsObligationRow {
  return {
    id: row.id,
    kind: row.kind,
    description: row.description,
    amountMinor: row.amount_minor,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    dueDate: row.due_date,
    state: row.state,
    category: row.category,
    purpose: row.purpose,
    paymentExpenseId: row.payment_expense_id,
  };
}

type ReadResult = {
  data: unknown[] | null;
  count: number | null;
  error: PostgrestError | null;
};

function bounded<Row>(result: ReadResult, limit: number) {
  const data = (result.data ?? []) as Row[];
  // An exact count also detects a lower server-side PostgREST row cap.
  return { rows: data.slice(0, limit), truncated: data.length > limit || (result.count ?? 0) > data.length };
}

export class SupabaseMoneyAnalyticsRepository implements MoneyAnalyticsRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  private read(table: string, columns: string, actor: AuthenticatedActor) {
    return this.supabase.from(table).select(columns, { count: "exact" }).eq("owner_user_id", actor.userId);
  }

  private periods(actor: AuthenticatedActor, window: MoneyAnalyticsWindow) {
    let query = this.read("money_periods", PERIOD_COLUMNS, actor)
      .lte("start_date", window.localToday).neq("initialization", "uninitialized");
    if (window.mode === "calendar") query = query.gte("end_date", window.startDate);
    return query.order("start_date", { ascending: false }).order("id", { ascending: false });
  }

  private movements(actor: AuthenticatedActor, endDateExclusive: string) {
    return this.read("personal_expenses", MOVEMENT_COLUMNS, actor)
      .is("deleted_at", null).neq("kind", "opening").lt("booking_date", endDateExclusive)
      .order("booking_date", { ascending: false }).order("id", { ascending: false });
  }

  async listMoneyAnalyticsData(actor: AuthenticatedActor, window: MoneyAnalyticsWindow): Promise<RepositoryResult<MoneyAnalyticsData>> {
    let movements = this.movements(actor, window.endDateExclusive);
    let closes = this.read("money_day_closes", CLOSE_COLUMNS, actor).lt("close_date", window.endDateExclusive);
    let visits = this.read("money_coffee_visits", VISIT_COLUMNS, actor).lt("local_date", window.endDateExclusive);
    let obligations = this.read("money_obligations", OBLIGATION_COLUMNS, actor).lt("period_start", window.endDateExclusive);
    if (window.mode === "calendar") {
      movements = movements.gte("booking_date", window.previousStartDate);
      closes = closes.gte("close_date", window.startDate);
      visits = visits.gte("local_date", window.startDate);
      obligations = obligations.gte("period_end", window.startDate);
    }

    const reads = await Promise.all([
      this.periods(actor, window).limit(PERIOD_LIMIT + 1),
      movements.limit(MONEY_MOVEMENT_LIMIT + 1),
      this.read("money_budget_plans", PLAN_COLUMNS, actor).order("id").limit(SUPPORTING_ROW_LIMIT + 1),
      closes.order("close_date", { ascending: false }).order("id").limit(SUPPORTING_ROW_LIMIT + 1),
      visits.order("local_date", { ascending: false }).order("id").limit(SUPPORTING_ROW_LIMIT + 1),
      this.read("money_coffee_visit_lines", VISIT_LINE_COLUMNS, actor).order("visit_id").order("expense_id").limit(SUPPORTING_ROW_LIMIT + 1),
      obligations.order("period_start", { ascending: false }).order("id").limit(SUPPORTING_ROW_LIMIT + 1),
    ]);
    const failed = reads.find((read) => read.error);
    if (failed) return { ok: false, error: sanitizeSupabaseError(failed.error) };
    const periods = bounded<DbPeriod>(reads[0], PERIOD_LIMIT);
    const ledger = bounded<DbMovement>(reads[1], MONEY_MOVEMENT_LIMIT);
    const plans = bounded<DbPlan>(reads[2], SUPPORTING_ROW_LIMIT);
    const dayCloses = bounded<DbClose>(reads[3], SUPPORTING_ROW_LIMIT);
    const coffeeVisits = bounded<DbVisit>(reads[4], SUPPORTING_ROW_LIMIT);
    const lines = bounded<DbVisitLine>(reads[5], SUPPORTING_ROW_LIMIT);
    const fixed = bounded<DbObligation>(reads[6], SUPPORTING_ROW_LIMIT);
    return {
      ok: true,
      value: {
        periods: periods.rows.map(periodRow),
        movements: ledger.rows.map(movementRow),
        budgetPlans: plans.rows.map(budgetPlanRow),
        dayCloses: dayCloses.rows.map((row) => ({
          id: row.id, periodId: row.period_id, closeDate: row.close_date, snapshot: row.snapshot,
        })),
        coffeeVisits: coffeeVisits.rows.map((row) => ({
          id: row.id, localDate: row.local_date, timezone: row.timezone, note: row.note,
        })),
        coffeeVisitLines: lines.rows.map((row): MoneyAnalyticsCoffeeVisitLineRow => ({
          visitId: row.visit_id, expenseId: row.expense_id,
        })),
        obligations: fixed.rows.map(obligationRow),
        truncated: [periods, ledger, plans, dayCloses, coffeeVisits, lines, fixed].some((result) => result.truncated),
      },
    };
  }

  async listMoneyDrilldownSlice(actor: AuthenticatedActor, input: MoneyDrilldownSliceQuery): Promise<RepositoryResult<MoneyDrilldownSlice>> {
    const { window, drilldown } = input;
    let movements = this.movements(actor, window.endDateExclusive);
    if (window.mode === "calendar") movements = movements.gte("booking_date", window.startDate);
    switch (drilldown.kind) {
      case "period": movements = movements.eq("period_id", drilldown.periodId); break;
      case "day": movements = movements.eq("booking_date", drilldown.localDate); break;
      case "week":
        movements = movements.gte("booking_date", drilldown.weekStart)
          .lt("booking_date", addDaysToIsoDate(drilldown.weekStart, 7));
        break;
      case "category": movements = movements.eq("kind", "expense").eq("category", drilldown.category); break;
      case "merchant": movements = movements.eq("kind", "expense"); break;
    }
    const [ledgerRead, periodsRead]: [ReadResult, ReadResult] = await Promise.all([
      movements.limit(MONEY_DRILLDOWN_FETCH_LIMIT + 1),
      window.mode === "periods"
        ? this.periods(actor, window).limit((window.range === "3p" ? 3 : 6))
        : { data: [], count: null, error: null },
    ]);
    const error = ledgerRead.error ?? periodsRead.error;
    if (error) return { ok: false, error: sanitizeSupabaseError(error) };
    const periodData = (periodsRead.data ?? []) as DbPeriod[];
    const ledger = bounded<DbMovement>(ledgerRead, MONEY_DRILLDOWN_FETCH_LIMIT);
    const filtered = filterMoneyDrilldownRows(ledger.rows.map(movementRow), periodData.map(periodRow), input);
    const expectedPeriods = window.range === "3p" ? 3 : 6;
    const periodsTruncated = window.mode === "periods" &&
      periodData.length < Math.min(expectedPeriods, periodsRead.count ?? periodData.length);
    return { ok: true, value: { rows: filtered.rows, hasMore: filtered.hasMore || ledger.truncated || periodsTruncated } };
  }
}
