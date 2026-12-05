import { Suspense } from "react";
import { redirect } from "next/navigation";
import {
  createAuthenticatedActor,
  getCurrentMoneyReserves,
  getExpenseSummary,
  getMoneyBudgetPlan,
  getMoneyCoffeeVisitUsage,
  getMoneyMovementTotals,
  getMoneyPeriodSpending,
  getMoneyRolloverPreviewForPeriod,
  getMoneyState,
  getMoneyPeriodSelection,
  getMoneyWorkbook,
  listMoneyRolloverBridges,
  listMovements,
  type MoneyMovementTotals,
  type MoneyState,
  type MoneyWorkbook,
} from "@ega/application";
import {
  SupabaseExpenseRepository,
  SupabaseMoneyBudgetRepository,
  SupabaseMoneyCoffeeRepository,
  SupabaseMoneyPeriodRepository,
  SupabaseMoneyRepository,
  SupabaseMoneyRolloverRepository,
  SupabaseObligationRepository,
} from "@ega/data-access";
import type { MoneyLedgerRow } from "@ega/domain/money";
import { getLocalDateInTimezone } from "@ega/domain";
import {
  MONEY_DEFAULT_TIMEZONE,
  MONEY_TRACKED_CASH_BOUNDARY,
  resolveMoneyProjectionCutoff,
} from "@ega/domain/money";
import { WorkspacePageHeader } from "@/components/layout/workspace-page-header";
import { RefreshOnFocus } from "@/components/refresh-on-focus";
import { moneyDefaultBookingDate } from "@/lib/money/money-wall-time";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/services/auth-service";
import { getWebTimeContext } from "@/lib/services/time-context-service";
import { getWebUserPreferencesState } from "@/lib/services/user-preferences-service";
import { MoneyWorkbookPanel } from "./_components/money-workbook-panel";
import { MoneyNavigation } from "./_components/money-navigation";
import { MoneyQuickEntry } from "./_components/money-quick-entry";
import { MoneyPrimarySummary } from "./_components/money-primary-summary";
import { MoneyHistory } from "./_components/money-history";
import { MoneyPeriodPanel } from "./_components/money-period-panel";
import { MoneyRolloverPanel } from "./_components/money-rollover-panel";
import { MoneyRolloverVariancePanel } from "./_components/money-rollover-variance-panel";
import { MoneyDayClosePanel } from "./_components/money-day-close-panel";
import { MoneyBudgetPlanPanel } from "./_components/money-budget-plan-panel";
import {
  MoneyCapsPanel,
  MoneyExportPanel,
  MoneyRecordedSpendingPanel,
  MoneyReservesPanel,
} from "./_components/money-overview-panels";
import {
  closeMoneyDayAction,
  createMoneyPeriodAction,
  rebaseMoneyDayStartBaselineAction,
  rolloverMoneyPeriodAction,
  saveBudgetPlanAction,
  saveCategoryCapsAction,
  updateMoneySettingsAction,
} from "./actions";
import {
  MONEY_HISTORY_KIND_OPTIONS,
  MONEY_PAGE_SIZE,
  moneyHref,
  resolveMoneyHistoryState,
} from "./pagination";

export const dynamic = "force-dynamic";
export const metadata = { title: "Money", description: "Your personal expense ledger." };

type Props = {
  searchParams: Promise<{
    tab?: string;
    expenseOffset?: string;
    movementOffset?: string;
    offset?: string;
    kind?: string;
    periodId?: string;
    scope?: string;
    q?: string;
  }>;
};

type MoneyClient = Awaited<ReturnType<typeof createClient>>;
type MoneyActor = ReturnType<typeof createAuthenticatedActor>;

/**
 * Plan-tab budget/caps panels. Streamed behind <Suspense> in the page so the
 * heading and period section render without waiting for these reads; the
 * reads themselves (and their per-read fallbacks) are unchanged from the
 * previous in-page awaits, now running as one parallel group instead of the
 * old sequential preferences-then-summary tail.
 */
async function PlanBudgetPanels({
  actor,
  client,
  period,
  timezone,
  localToday,
  timeContextFailed,
}: {
  actor: MoneyActor;
  client: MoneyClient;
  period: MoneyState["period"];
  timezone: string;
  localToday: string;
  timeContextFailed: boolean;
}) {
  const [budgetResult, spendingResult, coffeeUsageResult, prefsState, summaryResult] =
    await Promise.all([
      period
        ? getMoneyBudgetPlan(
            actor,
            {
              budgets: new SupabaseMoneyBudgetRepository(client),
              periods: new SupabaseMoneyPeriodRepository(client),
            },
            { periodStartDate: period.startDate, periodEndDate: period.endDate },
          ).catch(() => null)
        : Promise.resolve(null),
      period
        ? getMoneyPeriodSpending(
            actor,
            new SupabaseExpenseRepository(client),
            {
              periodStartDate: period.startDate,
              periodEndDate: period.endDate,
              timezone: period.timezone,
            },
          ).catch(() => null)
        : Promise.resolve(null),
      period
        ? getMoneyCoffeeVisitUsage(
            actor,
            new SupabaseMoneyCoffeeRepository(client),
            { from: period.startDate, to: period.endDate },
          ).catch(() => null)
        : Promise.resolve(null),
      getWebUserPreferencesState().catch(() => null),
      // A time-context outage makes the summary cutoff ambiguous; report the
      // summary as unavailable rather than presenting a default-timezone total.
      timeContextFailed
        ? Promise.resolve(null)
        : getExpenseSummary(
            actor,
            new SupabaseExpenseRepository(client),
            { localDate: localToday, timezone },
          ).catch(() => null),
    ]);
  const caps = prefsState?.preferences.categoryCaps ?? {};
  const summary = summaryResult?.ok ? summaryResult.data : null;
  const periodSpending = spendingResult?.ok ? spendingResult.data : null;

  return (
    <>
      <MoneyBudgetPlanPanel
        period={period}
        budget={budgetResult}
        spending={periodSpending}
        coffeeUsage={coffeeUsageResult}
        action={saveBudgetPlanAction}
      />
      <MoneyCapsPanel summary={summary} caps={caps} action={saveCategoryCapsAction} />
      <details className="mt-6 rounded border border-ega-border p-3">
        <summary className="cursor-pointer text-[length:var(--text-body)] font-semibold">
          Spending summaries
        </summary>
        <MoneyRecordedSpendingPanel summary={summary} />
      </details>
    </>
  );
}

/**
 * Plan-tab rollover/variance panels. Streamed behind <Suspense> like the
 * budget panels; bridge and preview reads keep their previous gates and
 * per-read fallbacks.
 */
async function PlanRolloverPanels({
  actor,
  client,
  period,
  persistedTimezone,
  now,
}: {
  actor: MoneyActor;
  client: MoneyClient;
  period: NonNullable<MoneyState["period"]>;
  persistedTimezone: string | null;
  now: Date;
}) {
  const [bridges, preview] = await Promise.all([
    listMoneyRolloverBridges(
      actor, new SupabaseMoneyRolloverRepository(client), period.id,
    ).catch(() => null),
    period.lifecycle === "ended" || period.lifecycle === "superseded" ||
    period.lifecycle === "tracking"
      ? getMoneyRolloverPreviewForPeriod(
          actor,
          {
            repository: new SupabaseMoneyRolloverRepository(client),
            obligations: new SupabaseObligationRepository(client),
          },
          period.id,
          { now, timezone: persistedTimezone },
        ).catch(() => null)
      : null,
  ]);
  const rolloverPreview = preview?.ok ? preview.data : null;
  const rolloverPreviewError = preview && !preview.ok ? preview.errorMessage : null;
  const rolloverBridges = bridges?.ok ? bridges.data.bridges : null;
  const rolloverBridgesTruncated = bridges?.ok ? bridges.data.truncated : false;
  const rolloverBridgesError = bridges?.ok
    ? null
    : "Historical correction variances could not be loaded right now.";
  const lifecycle = period.lifecycle;

  return (
    <>
      <MoneyRolloverVariancePanel
        bridges={rolloverBridges}
        truncated={rolloverBridgesTruncated}
        unavailableReason={rolloverBridgesError}
      />
      {(lifecycle === "tracking" ||
        lifecycle === "superseded" ||
        lifecycle === "ended") ? (
        <MoneyRolloverPanel
          preview={rolloverPreview}
          previewUnavailableReason={rolloverPreviewError}
          action={rolloverMoneyPeriodAction}
        />
      ) : (
        <p className="mt-3 text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
          This period is {lifecycle?.replaceAll("_", " ")}. Continue from its successor;
          historical corrections remain visible above.
        </p>
      )}
    </>
  );
}

export default async function MoneyPage({ searchParams }: Props) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/money");
  const params = await searchParams;
  const tab = params.tab === "plan" ? "plan"
    : params.tab === "ledger" || (!params.tab && (
      params.kind !== undefined || params.offset !== undefined ||
      params.expenseOffset !== undefined || params.movementOffset !== undefined ||
      params.scope !== undefined || params.q !== undefined
    )) ? "ledger" : "cockpit";
  const { offset, kind, scope, search } = resolveMoneyHistoryState(params);
  const selectedPeriodId =
    typeof params.periodId === "string" && params.periodId.trim()
      ? params.periodId.trim()
      : null;
  const client = await createClient();
  const actor = createAuthenticatedActor(user.id);
  let moneyState: MoneyState | null = null;
  let periodSelection: Pick<MoneyState, "period" | "history"> | null = null;
  let movements: MoneyLedgerRow[] | null = null;
  let movementTotals: MoneyMovementTotals | null = null;
  let totalsUnavailable = false;
  let movementsHasMore = false;
  let reserveResult: Awaited<ReturnType<typeof getCurrentMoneyReserves>> | null = null;
  let workbook: MoneyWorkbook | null = null;
  let timezone: string = MONEY_DEFAULT_TIMEZONE;
  let persistedTimezone: string | null = null;
  let timeContextFailed = false;
  const now = new Date();
  try {
    const time = await getWebTimeContext();
    persistedTimezone = time.persistedTimezone;
    timezone = time.persistedTimezone ?? MONEY_DEFAULT_TIMEZONE;
    const periods = new SupabaseMoneyPeriodRepository(client);
    if (tab === "ledger") {
      const selection = await getMoneyPeriodSelection(actor, periods, selectedPeriodId);
      periodSelection = selection.ok ? selection.data : null;
    } else {
      const stateResult = await getMoneyState(
        actor,
        periods,
        { periodId: selectedPeriodId ?? undefined },
        { now, timezone: time.persistedTimezone, includeRetainedCloseHistory: tab === "cockpit" },
      );
      moneyState = stateResult.ok ? stateResult.data : null;
      periodSelection = moneyState;
    }

    const cockpitState = tab === "cockpit" && moneyState?.period ? moneyState : null;
    const reserveRead = cockpitState?.period
      ? getCurrentMoneyReserves(actor, {
          period: cockpitState.period,
          periods: new SupabaseMoneyPeriodRepository(client),
          budgets: new SupabaseMoneyBudgetRepository(client),
          cutoffDate: cockpitState.dateResolution.projectionCutoffDate,
          localToday: cockpitState.localToday,
        }).catch(() => null)
      : null;
    const workbookRead = cockpitState && reserveRead ? getMoneyWorkbook(
      actor, new SupabaseMoneyRepository(client), cockpitState,
      reserveRead.then((reserve) => reserve?.ok ? reserve.data : null),
    ).catch(() => null) : null;

    if (tab !== "plan" && (periodSelection || scope === "all")) {
      const moneyRepository = new SupabaseMoneyRepository(client);
      const cutoff = resolveMoneyProjectionCutoff({
        localToday: getLocalDateInTimezone(now, timezone),
        period: periodSelection?.period ?? null,
      }).date;
      const [movementsResult, totalsResult, reserve, trends] = await Promise.all([
        listMovements(
          actor,
          moneyRepository,
          {
            limit: String(tab === "cockpit" ? 5 : MONEY_PAGE_SIZE),
            offset: String(offset),
            ...(scope === "period" && periodSelection?.period
              ? {
                  from: periodSelection.period.startDate,
                  to: periodSelection.period.endDate,
                }
              : {}),
            ...(kind ? { kind } : {}),
          },
          { timezone, now, merchantSearch: search },
        ).catch(() => null),
        tab === "ledger" && periodSelection ? getMoneyMovementTotals(
          actor,
          moneyRepository,
          { cutoff },
          { cutoff, startDate: periodSelection?.period?.startDate ?? null, timezone },
        ).catch(() => null) : null,
        reserveRead,
        workbookRead,
      ]);
      movements = movementsResult?.ok ? movementsResult.data.movements : null;
      movementsHasMore = movementsResult?.ok ? movementsResult.data.pagination.hasMore : false;
      movementTotals = totalsResult?.ok ? totalsResult.data.totals : null;
      totalsUnavailable = !totalsResult?.ok;
      reserveResult = reserve;
      workbook = trends;
    }
    // Plan-tab budget/rollover reads live in the streamed PlanBudgetPanels /
    // PlanRolloverPanels sections below; they no longer block this await.
  } catch {
    moneyState = null;
    movements = null;
    movementTotals = null;
    totalsUnavailable = true;
    reserveResult = null;
    periodSelection = null;
    timeContextFailed = true;
  }

  const localToday = getLocalDateInTimezone(now, timezone);
  const trackingPeriod =
    periodSelection?.history.find((entry) => entry.lifecycle === "tracking") ??
    (periodSelection?.period?.lifecycle === "tracking" ? periodSelection.period : null);
  // The tracking period timezone owns a Money write day. Prefilling the owner
  // date instead would show one day while the server books the other around
  // midnight; the owner zone is only the fallback before any period exists.
  const defaultBookingDate = moneyDefaultBookingDate({
    now,
    trackingPeriodTimezone: trackingPeriod?.timezone ?? null,
    ownerTimezone: timezone,
  });
  const selectedPeriod = periodSelection?.period ?? null;
  const totalsCutoff = resolveMoneyProjectionCutoff({ localToday, period: selectedPeriod }).date;
  const selectedPeriodLabel = selectedPeriod
    ? `Totals for ${selectedPeriod.startDate}–${selectedPeriod.endDate} through ${totalsCutoff}`
    : `Totals for all recorded history through ${totalsCutoff}`;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <WorkspacePageHeader title="Money" description="Your personal expense ledger." />

      <MoneyNavigation active={tab} periodId={selectedPeriodId} />

      {periodSelection?.history.length ? (
        <form method="get" action="/money" className="mt-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="tab" value={tab} />
          {tab === "ledger" && kind ? <input type="hidden" name="kind" value={kind} /> : null}
          {tab === "ledger" && search ? <input type="hidden" name="q" value={search} /> : null}
          {tab === "ledger" && scope === "all" ? <input type="hidden" name="scope" value="all" /> : null}
          <label className="flex flex-col gap-1 text-sm">
            Period
            <select name="periodId" defaultValue={selectedPeriodId ?? ""} className="input-instrument min-h-11">
              <option value="">Current period</option>
              {periodSelection.history.map((period) => (
                <option key={period.id} value={period.id}>{period.startDate} – {period.endDate}</option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn-instrument min-h-11 px-3">View period</button>
        </form>
      ) : null}

      {tab === "cockpit" && moneyState ? (
        <MoneyPrimarySummary moneyState={moneyState} reserve={reserveResult} />
      ) : !periodSelection ? (
        <section role="alert" className="mt-5 rounded-lg border border-ega-border p-5">
          <h2 className="text-[length:var(--text-section)] font-semibold">
            Money state unavailable
          </h2>
          <p className="mt-2 text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
            {tab === "ledger" ? "Period selection is temporarily unavailable." : "Recorded cash, safe-to-spend and the daily reference cannot be verified right now."}
          </p>
          <a className="mt-2 inline-block underline" href={tab === "ledger"
            ? moneyHref({ periodId: selectedPeriodId, offset, kind, scope, search })
            : `/money?tab=${tab}${selectedPeriodId ? `&periodId=${encodeURIComponent(selectedPeriodId)}` : ""}`
          }>Retry</a>
        </section>
      ) : null}

      <MoneyQuickEntry ownerKey={user.id} defaultBookingDate={defaultBookingDate} />

      {tab !== "plan" ? <MoneyHistory
        ownerKey={user.id}
        movements={movements}
        totals={movementTotals}
        totalsUnavailable={totalsUnavailable}
        compact={tab === "cockpit"}
        search={search}
        hasMore={movementsHasMore}
        offset={offset}
        kind={kind}
        kindOptions={MONEY_HISTORY_KIND_OPTIONS}
        periodId={selectedPeriodId ?? selectedPeriod?.id ?? null}
        timezone={timezone}
        selectedPeriodLabel={selectedPeriodLabel}
        historyScopeLabel={
          scope === "period" && selectedPeriod
            ? `History is scoped to ${selectedPeriod.startDate}–${selectedPeriod.endDate}.`
            : selectedPeriod
              ? `History covers all recorded movements. Totals cover ${selectedPeriod.startDate}–${selectedPeriod.endDate}.`
              : "History covers all recorded movements."
        }
        scope={scope}
        trackingPeriod={
          trackingPeriod
            ? {
                id: trackingPeriod.id,
                startDate: trackingPeriod.startDate,
                endDate: trackingPeriod.endDate,
              }
            : null
        }
      /> : null}

      {tab === "cockpit" && moneyState && (!moneyState.period || moneyState.opening.status === "unknown") ? (
        <a className="mt-4 inline-block underline" href={`/money?tab=plan${selectedPeriodId ? `&periodId=${encodeURIComponent(selectedPeriodId)}` : ""}#money-period`}>
          {moneyState.period ? "Set opening cash" : "Set up a Money period"}
        </a>
      ) : null}

      {tab === "cockpit" && moneyState?.period ? (
        <a className="mt-4 inline-block underline" href={`/money?tab=plan&periodId=${moneyState.period.id}#money-rollover`}>
          Review period finalization
        </a>
      ) : null}
      {tab === "cockpit" && moneyState?.period ? <MoneyWorkbookPanel workbook={workbook} /> : null}

      {tab === "cockpit" ? (
        <section id="money-savings" aria-labelledby="money-savings-heading" className="mt-6">
          <h2 id="money-savings-heading" className="text-[length:var(--text-section)] font-semibold">
            Savings and emergency protection
          </h2>
          <p className="mt-1 text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
            Funded savings are money already moved outside spendable cash. The savings target is a
            plan and the emergency reserve is protected capacity, not a payment.
          </p>
          <MoneyReservesPanel reserve={reserveResult} />
        </section>
      ) : null}

      {tab === "plan" ? (
        <>
          <section id="money-budget" className="mt-6" aria-labelledby="money-budget-heading">
            <h2 id="money-budget-heading" className="text-[length:var(--text-section)] font-semibold">
              Budget and advisory caps
            </h2>
            <Suspense fallback={null}>
              <PlanBudgetPanels
                actor={actor}
                client={client}
                period={moneyState?.period ?? null}
                timezone={timezone}
                localToday={localToday}
                timeContextFailed={timeContextFailed}
              />
            </Suspense>
          </section>

          <section id="money-period" aria-labelledby="money-period-area-heading" className="mt-6">
            <h2 id="money-period-area-heading" className="text-[length:var(--text-section)] font-semibold">
              Period setup and settings
            </h2>
            {moneyState ? (
              <MoneyPeriodPanel
                key={`${moneyState.period?.id ?? "none"}:${moneyState.period?.version ?? 0}`}
                localToday={moneyState.localToday}
                timezone={moneyState.timezone}
                period={moneyState.period}
                opening={moneyState.opening}
                cash={moneyState.cash}
                history={moneyState.history}
                legacyReviewRequired={
                  moneyState.legacy.available && moneyState.legacy.reviewRequired
                }
                selectedPeriodId={selectedPeriodId}
                createAction={createMoneyPeriodAction}
                updateAction={updateMoneySettingsAction}
                rebaseAction={rebaseMoneyDayStartBaselineAction}
                initialSetupIncomplete={moneyState.dayStartBaseline?.unavailableReason === "initial_setup_incomplete"}
              />
            ) : (
              <p className="mt-2 text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
                Period setup is unavailable while the Money state cannot be loaded.
              </p>
            )}
          </section>
        </>
      ) : null}

      {tab === "ledger" ? (
        <MoneyExportPanel localToday={localToday} kind={kind} period={scope === "period" ? selectedPeriod : null} />
      ) : null}

      {tab === "cockpit" && moneyState?.period ? (
        <section id="money-close" aria-labelledby="money-close-area-heading" className="mt-6">
          <h2 id="money-close-area-heading" className="text-[length:var(--text-section)] font-semibold">
            Optional day close
          </h2>
          <MoneyDayClosePanel
            key={`close:${moneyState.period.id}:${moneyState.period.version}`}
            period={moneyState.period}
            dayClose={moneyState.dayClose}
            lastClose={moneyState.lastClose}
            recentCloses={moneyState.recentCloses.slice(0, 12)}
            dayClosesUnavailable={moneyState.dayClosesUnavailable}
            unverifiedDates={moneyState.unverifiedDates}
            unverifiedDayCount={moneyState.unverifiedDayCount}
            action={closeMoneyDayAction}
          />
        </section>
      ) : null}

      {tab === "plan" && moneyState?.period ? (
        <section id="money-rollover" aria-labelledby="money-rollover-area-heading" className="mt-6">
          <h2 id="money-rollover-area-heading" className="text-[length:var(--text-section)] font-semibold">
            Finalize, roll over and audit
          </h2>
          <Suspense fallback={null}>
            <PlanRolloverPanels
              actor={actor}
              client={client}
              period={moneyState.period}
              persistedTimezone={persistedTimezone}
              now={now}
            />
          </Suspense>
        </section>
      ) : null}

      <p className="mt-6 text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
        Tracked cash boundary: {MONEY_TRACKED_CASH_BOUNDARY.spendableCash}. A savings
        transfer {MONEY_TRACKED_CASH_BOUNDARY.savingsTransfer}; an internal transfer has{" "}
        {MONEY_TRACKED_CASH_BOUNDARY.internalTransfer}.
      </p>

      <RefreshOnFocus />
    </main>
  );
}
