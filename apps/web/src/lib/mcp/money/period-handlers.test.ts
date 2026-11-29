// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createMcpAuthInfo } from "@/lib/mcp/auth-info";
import type { McpPrincipal } from "@/lib/mcp/principal";
import { createMcpMoneyPeriodHandlers } from "./period-handlers";

const mocks = vi.hoisted(() => ({
  getMoneyState: vi.fn(),
  getMoneyWorkbook: vi.fn(),
  getCurrentMoneyReserves: vi.fn(),
  createMoneyPeriod: vi.fn(),
  updateMoneySettings: vi.fn(),
  rebaseMoneyDayStartBaseline: vi.fn(),
  listMoneyRolloverBridges: vi.fn(),
  rolloverMoneyPeriod: vi.fn(),
  timezoneGet: vi.fn(),
}));

vi.mock("@ega/application", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ega/application")>();
  return {
    ...actual,
    getMoneyState: mocks.getMoneyState,
    getMoneyWorkbook: mocks.getMoneyWorkbook,
    getCurrentMoneyReserves: mocks.getCurrentMoneyReserves,
    createMoneyPeriod: mocks.createMoneyPeriod,
    updateMoneySettings: mocks.updateMoneySettings,
    rebaseMoneyDayStartBaseline: mocks.rebaseMoneyDayStartBaseline,
    listMoneyRolloverBridges: mocks.listMoneyRolloverBridges,
    rolloverMoneyPeriod: mocks.rolloverMoneyPeriod,
  };
});

vi.mock("@ega/data-access", () => ({
  SupabaseMoneyPeriodRepository: class {},
  SupabaseMoneyRepository: class {},
  SupabaseMoneyBudgetRepository: class {},
  SupabaseMoneyRolloverRepository: class {},
  SupabaseObligationRepository: class {},
  SupabaseTimeContextRepository: class {
    getTimezone = mocks.timezoneGet;
  },
}));

const WRITER_PRINCIPAL: McpPrincipal = {
  ownerUserId: "00000000-0000-4000-8000-000000000001",
  oauthClientId: "hermes-client",
  grantId: "10000000-0000-4000-8000-000000000001",
  permissionProfile: "personal_operations_writer",
  permissionsVersion: 1,
  permissions: ["today.read", "timer.read", "personal_ops.read", "personal_ops.write"],
};

const READER_PRINCIPAL: McpPrincipal = {
  ...WRITER_PRINCIPAL,
  permissionProfile: "personal_operations",
  permissions: ["today.read", "timer.read", "personal_ops.read"],
};

const WORKSPACE_PRINCIPAL: McpPrincipal = {
  ...WRITER_PRINCIPAL,
  permissionProfile: "workspace_manager",
  permissions: ["today.read", "today.update", "timer.read", "timer.create", "timer.update"],
};

const PERIOD = {
  id: "00000000-0000-4000-8000-000000000002",
  startDate: "2026-11-09",
  endDate: "2026-11-30",
  currency: "MAD",
  timezone: "Africa/Casablanca",
  activeDate: "2026-11-11",
  lifecycle: "tracking",
  initialization: "initialized",
  dayStartSetupCompleted: true,
  openingMovementId: "00000000-0000-4000-8000-000000000003",
  provenance: {
    opening: {
      source: "user_entered",
      recordedAt: "2026-11-11T10:00:00.000Z",
      cutoffDate: "2026-11-08",
      evidence: null,
      note: null,
      corrections: [],
    },
    createdFrom: "web",
  },
  settings: {},
  version: 2,
  createdAt: "2026-11-11T10:00:00.000Z",
  updatedAt: "2026-11-11T10:00:00.000Z",
} as const;

const STATE = {
  localToday: "2026-11-13",
  timezone: "Africa/Casablanca",
  period: PERIOD,
  opening: {
    status: "known",
    amountMinor: 50000,
    currency: "MAD",
    bookingDate: "2026-11-09",
    version: 1,
    openingMovementId: PERIOD.openingMovementId,
  },
  cash: {
    available: true,
    currency: "MAD",
    basis: "recorded",
    cutoffDate: "2026-11-11",
    openingMinor: 50000,
    inflowsMinor: 0,
    outflowsMinor: 1100,
    recordedCashMinor: 48900,
    recordCount: 1,
  },
  dayStartBaseline: {
    availability: "available",
    unavailableReason: null,
    cashMinor: 48900,
    commitmentsMinor: 0,
    savingsTargetMinor: 0,
    savingsFundedMinor: 0,
    emergencyTargetMinor: 0,
    emergencyUsedMinor: 0,
    dailyReference: { available: true, algorithm: "safe-flexible-start-of-day-v1", daysRemaining: 20, safePoolMinor: 48900, referenceMinor: 2445, dailyIncludedExpenseMinor: 0, dailyRemainingMinor: 2445 },
  },
  dayStartBaselineUnavailable: false,
  dateResolution: {
    localToday: "2026-11-13",
    timezone: "Africa/Casablanca",
    activeDate: "2026-11-11",
    periodTimezone: "Africa/Casablanca",
    datesDiffer: true,
    requestedDate: null,
    requestedMode: null,
    resolvedDate: "2026-11-11",
    basis: "active_day",
    periodRelation: "in_period",
    projectionCutoffDate: "2026-11-13",
    projectionBasis: "local_today",
    projectionClampedToPeriod: false,
  },
  history: [],
  historyUnavailable: false,
  legacy: {
    available: true,
    totalExpenseCount: 0,
    assignedToPeriodCount: 0,
    inPeriodUnassignedCount: 0,
    bookingDateAssignment: "derived_from_occurred_at_in_owner_timezone",
    reviewRequired: false,
  },
};

function authInfo(principal: McpPrincipal) {
  return createMcpAuthInfo("token-money", principal);
}

function structured(result: { structuredContent?: unknown }) {
  return result.structuredContent as {
    ok: boolean;
    error?: { code: string; message: string };
    [key: string]: unknown;
  };
}

function handlers() {
  return createMcpMoneyPeriodHandlers({
    createUserClient: () => ({} as never),
    now: () => new Date("2026-11-13T12:00:00.000Z"),
  });
}

describe("Money MCP tools", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes a savings discrepancy rejection and acceptance retry through the MCP boundary", async () => {
    mocks.timezoneGet.mockResolvedValue({ ok: true, value: "Africa/Casablanca" });
    mocks.rolloverMoneyPeriod
      .mockResolvedValueOnce({ ok: false, code: "validation", errorMessage: "Accept the savings target difference" })
      .mockResolvedValueOnce({ ok: true, data: { record: { id: "rollover-1" }, replayed: false, reconciliation: {}, weekWindows: [] } });
    const input = {
      operationId: "operation-1", periodId: PERIOD.id, expectedVersion: 2,
      startDate: "2026-12-01", endDate: "2026-12-31", opening: { mode: "carry_forward" as const },
    };
    const h = handlers();
    const rejected = await h.rolloverMoneyPeriod(authInfo(WRITER_PRINCIPAL), input);
    expect(structured(rejected).error).toEqual({ code: "INVALID_ARGUMENT", message: "Accept the savings target difference" });
    const accepted = await h.rolloverMoneyPeriod(authInfo(WRITER_PRINCIPAL), { ...input, operationId: "operation-2", acceptClosingDifferenceNote: "Reviewed savings shortfall", acceptUnverifiedDaysNote: "Reviewed unverified days" });
    expect(structured(accepted)).toMatchObject({ ok: true, record: { id: "rollover-1" }, operationId: "operation-2" });
    expect(mocks.rolloverMoneyPeriod.mock.calls[0][2]).toMatchObject({ sourcePeriodId: PERIOD.id, acceptClosingDifferenceNote: null, acceptUnverifiedDaysNote: null });
    expect(mocks.rolloverMoneyPeriod.mock.calls[1][2]).toMatchObject({ sourcePeriodId: PERIOD.id, acceptClosingDifferenceNote: "Reviewed savings shortfall", acceptUnverifiedDaysNote: "Reviewed unverified days" });
  });

  it("rebases day start only for finance writers and returns the canonical baseline", async () => {
    const baseline = { periodId: PERIOD.id, dayStart: "2026-11-13T00:00:00.000Z" };
    mocks.rebaseMoneyDayStartBaseline.mockResolvedValue({ ok: true, data: baseline });
    const h = handlers();
    const denied = await h.rebaseMoneyDayStartBaseline(authInfo(READER_PRINCIPAL), PERIOD.id);
    expect(structured(denied).error?.code).toBe("PERMISSION_DENIED");
    expect(mocks.rebaseMoneyDayStartBaseline).not.toHaveBeenCalled();
    const success = await h.rebaseMoneyDayStartBaseline(authInfo(WRITER_PRINCIPAL), PERIOD.id);
    expect(structured(success)).toMatchObject({ ok: true, baseline });
    expect(mocks.rebaseMoneyDayStartBaseline).toHaveBeenCalledTimes(1);
  });

  it("returns application rebase errors", async () => {
    mocks.rebaseMoneyDayStartBaseline.mockResolvedValue({ ok: false, code: "conflict", errorMessage: "Conflict" });
    const result = await handlers().rebaseMoneyDayStartBaseline(authInfo(WRITER_PRINCIPAL), PERIOD.id);
    expect(structured(result).error?.code).toBe("CONFLICT");
  });

  it("denies state to legacy workspace-only grants and allows explicit readers", async () => {
    mocks.timezoneGet.mockResolvedValue({ ok: true, value: "Africa/Casablanca" });
    mocks.getMoneyState.mockResolvedValue({ ok: true, data: STATE });
    mocks.getCurrentMoneyReserves.mockResolvedValue({ ok: true, data: { available: true, currency: "MAD", cutoffDate: "2026-11-13", reserves: { recordedCashMinor: 48900 }, dailyReference: { available: true, currency: "MAD", date: "2026-11-13", basis: "derived_start_of_day", historical: false, allowanceAvailable: true, algorithm: "safe-flexible-start-of-day-v1", daysRemaining: 18, safePoolMinor: 48900, referenceMinor: 2716, dailyIncludedExpenseMinor: 0, dailyRemainingMinor: 2716 } } });
    const h = handlers();

    const denied = await h.moneyState(authInfo(WORKSPACE_PRINCIPAL), {});
    expect(structured(denied).error?.code).toBe("PERMISSION_DENIED");

    const anonymous = await h.moneyState(undefined, {});
    expect(structured(anonymous).error?.code).toBe("UNAUTHENTICATED");

    const allowed = await h.moneyState(authInfo(READER_PRINCIPAL), { mode: "today" });
    expect(structured(allowed).ok).toBe(true);
    expect(structured(allowed).localToday).toBe("2026-11-13");
    expect(structured(allowed).dateResolution).toMatchObject({
      datesDiffer: true,
      activeDate: "2026-11-11",
    });
    expect(structured(allowed).analytics).toMatchObject({
      available: true,
      method: "safe-flexible-start-of-day-v1",
      projectionCutoffDate: "2026-11-13",
      projectionBasis: "local_today",
      projectionClampedToPeriod: false,
      setupComplete: true,
      dayStartBaseline: { dailyReference: { referenceMinor: 2445 } },
      reserves: {
        available: true,
        cutoffDate: "2026-11-13",
        dailyReference: {
          available: true,
          date: "2026-11-13",
          basis: "derived_start_of_day",
          referenceMinor: 2716,
        },
      },
    });
    expect(mocks.getCurrentMoneyReserves).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        period: PERIOD,
        cutoffDate: "2026-11-13",
        localToday: "2026-11-13",
      }),
    );
  });

  it("returns the shared workbook projection only when a finance reader requests it", async () => {
    mocks.timezoneGet.mockResolvedValue({ ok: true, value: "Africa/Casablanca" });
    mocks.getMoneyState.mockResolvedValue({ ok: true, data: STATE });
    mocks.getCurrentMoneyReserves.mockResolvedValue({ ok: false });
    const workbook = { cutoff: STATE.dateResolution.projectionCutoffDate };
    mocks.getMoneyWorkbook.mockResolvedValue(workbook);
    const h = handlers();

    const denied = await h.moneyState(authInfo(WORKSPACE_PRINCIPAL), { includeWorkbook: true });
    expect(structured(denied).error?.code).toBe("PERMISSION_DENIED");
    const ordinary = await h.moneyState(authInfo(READER_PRINCIPAL), {});
    expect(structured(ordinary)).not.toHaveProperty("workbook");
    expect(mocks.getMoneyWorkbook).not.toHaveBeenCalled();
    const projected = await h.moneyState(authInfo(READER_PRINCIPAL), { includeWorkbook: true });
    expect(structured(projected)).toMatchObject({ ok: true, workbook });
    expect(mocks.getMoneyWorkbook).toHaveBeenCalledWith(expect.anything(), expect.anything(), STATE, null);
  });

  it("labels ended-period analytics as historical without a spending allowance", async () => {
    mocks.timezoneGet.mockResolvedValue({ ok: true, value: "Africa/Casablanca" });
    mocks.getMoneyState.mockResolvedValue({ ok: true, data: {
      ...STATE,
      period: { ...PERIOD, lifecycle: "ended" },
      dayStartBaseline: { ...STATE.dayStartBaseline, dailyReference: {
        ...STATE.dayStartBaseline.dailyReference, historical: true, allowanceAvailable: false,
      } },
    } });
    mocks.getCurrentMoneyReserves.mockResolvedValue({ ok: true, data: {
      available: true,
      currency: "MAD",
      cutoffDate: "2026-11-30",
      reserves: { recordedCashMinor: 48900 },
      dailyReference: {
        available: true,
        currency: "MAD",
        date: "2026-11-30",
        basis: "day_start_baseline",
        historical: true,
        allowanceAvailable: false,
        algorithm: "safe-flexible-start-of-day-v1",
        daysRemaining: 1,
        safePoolMinor: 48900,
        referenceMinor: 48900,
        dailyIncludedExpenseMinor: 0,
        dailyRemainingMinor: 48900,
      },
    } });
    const result = structured(await handlers().moneyState(authInfo(READER_PRINCIPAL), {}));
    expect(result.analytics).toMatchObject({ available: true, historical: true, allowanceAvailable: false,
      dayStartBaseline: { dailyReference: { historical: true, allowanceAvailable: false } },
      reserves: { dailyReference: { historical: true, allowanceAvailable: false } } });
  });

  it("labels missing analytics unavailable without inventing values", async () => {
    mocks.timezoneGet.mockResolvedValue({ ok: true, value: "Africa/Casablanca" });
    mocks.getMoneyState.mockResolvedValue({ ok: true, data: {
      ...STATE, dayStartBaseline: null, dayStartBaselineUnavailable: true,
    } });
    mocks.getCurrentMoneyReserves.mockResolvedValue({ ok: true, data: { available: false, currency: "MAD", reason: "reserve_inputs_incomplete", cutoffDate: "2026-11-13", dailyReference: { available: false, currency: "MAD", date: "2026-11-13", basis: null, reason: "day_start_baseline_missing" } } });
    const result = structured(await handlers().moneyState(authInfo(READER_PRINCIPAL), {}));
    expect(result.analytics).toMatchObject({ available: false, reason: "baseline_unavailable", method: null, dayStartBaseline: null, reserves: { available: false, reason: "reserve_inputs_incomplete", dailyReference: { available: false, reason: "day_start_baseline_missing" } } });
  });

  it("explains incomplete initial setup and the explicit completion step", async () => {
    mocks.timezoneGet.mockResolvedValue({ ok: true, value: "Africa/Casablanca" });
    mocks.getMoneyState.mockResolvedValue({ ok: true, data: {
      ...STATE,
      period: { ...STATE.period, dayStartSetupCompleted: false },
      dayStartBaseline: { ...STATE.dayStartBaseline, availability: "unavailable", unavailableReason: "initial_setup_incomplete", dailyReference: null },
      dayStartBaselineUnavailable: true,
    } });
    mocks.getCurrentMoneyReserves.mockResolvedValue({ ok: true, data: { available: false, currency: "MAD", reason: "reserve_inputs_incomplete", cutoffDate: "2026-11-13", dailyReference: { available: false, currency: "MAD", date: "2026-11-13", basis: null, reason: "initial_setup_incomplete" } } });
    const result = structured(await handlers().moneyState(authInfo(READER_PRINCIPAL), {}));
    expect(result.analytics).toMatchObject({ setupComplete: false, setupNextStep: expect.stringContaining("ega_money_rebase_day_start_baseline") });
    expect(result.analytics).toMatchObject({ available: false, reason: "baseline_unavailable", dayStartBaseline: { unavailableReason: "initial_setup_incomplete" } });
  });

  it("passes the explicit today/active-day mode and owner timezone to the shared use case", async () => {
    mocks.timezoneGet.mockResolvedValue({ ok: true, value: "Africa/Casablanca" });
    mocks.getMoneyState.mockResolvedValue({ ok: true, data: STATE });
    await handlers().moneyState(authInfo(READER_PRINCIPAL), {
      date: "2026-11-12",
      periodId: PERIOD.id,
    });

    const [, , query, options] = mocks.getMoneyState.mock.calls.at(-1)!;
    expect(query).toEqual({
      periodId: PERIOD.id,
      date: "2026-11-12",
      mode: undefined,
    });
    expect(options.timezone).toBe("Africa/Casablanca");
    expect(options.now).toBeInstanceOf(Date);
  });

  it("requires the write grant for settings and never auto-upgrades readers/workspace", async () => {
    const h = handlers();
    const input = { operationId: "op-1", version: 2, activeDate: "2026-11-10" };

    expect(
      structured(await h.updateMoneySettings(authInfo(READER_PRINCIPAL), input, "op-1")).error?.code,
    ).toBe("PERMISSION_DENIED");
    expect(
      structured(await h.updateMoneySettings(authInfo(WORKSPACE_PRINCIPAL), input, "op-1")).error?.code,
    ).toBe("PERMISSION_DENIED");
    expect(
      structured(await h.updateMoneySettings(undefined, input, "op-1")).error?.code,
    ).toBe("UNAUTHENTICATED");
  });

  it("updates the tracking period with expected version and maps validation/conflict", async () => {
    mocks.timezoneGet.mockResolvedValue({ ok: true, value: "Africa/Casablanca" });
    mocks.updateMoneySettings.mockResolvedValue({ ok: true, data: { ...PERIOD, activeDate: "2026-11-10" } });
    const h = handlers();

    const ok = await h.updateMoneySettings(
      authInfo(WRITER_PRINCIPAL),
      { operationId: "op-2", version: 2, activeDate: "2026-11-10" },
      "op-2",
    );
    expect(structured(ok).ok).toBe(true);
    expect(structured(ok).operationId).toBe("op-2");
    const [, , periodId, patch, options] = mocks.updateMoneySettings.mock.calls[0];
    expect(periodId).toBeUndefined();
    expect(patch).toEqual({ version: 2, activeDate: "2026-11-10" });
    expect(options.timezone).toBe("Africa/Casablanca");

    mocks.updateMoneySettings.mockResolvedValue({
      ok: false,
      code: "conflict",
      errorMessage: "The period changed.",
    });
    const conflict = await h.updateMoneySettings(
      authInfo(WRITER_PRINCIPAL),
      { operationId: "op-3", version: 1, activeDate: "2026-11-10" },
      "op-3",
    );
    expect(structured(conflict).error?.code).toBe("CONFLICT");

    mocks.updateMoneySettings.mockResolvedValue({
      ok: false,
      code: "validation",
      errorMessage: "Outside the period.",
    });
    const invalid = await h.updateMoneySettings(
      authInfo(WRITER_PRINCIPAL),
      { operationId: "op-4", version: 2, activeDate: "2026-12-10" },
      "op-4",
    );
    expect(structured(invalid).error?.code).toBe("INVALID_ARGUMENT");
  });

  it("creates a period when boundaries are supplied, including a known zero opening", async () => {
    mocks.timezoneGet.mockResolvedValue({ ok: true, value: "Africa/Casablanca" });
    mocks.createMoneyPeriod.mockResolvedValue({
      ok: true,
      data: { period: PERIOD, replayed: false },
    });
    const h = handlers();
    const result = await h.updateMoneySettings(
      authInfo(WRITER_PRINCIPAL),
      {
        operationId: "op-5",
        startDate: "2026-11-09",
        endDate: "2026-11-30",
        opening: { amountMinor: 0, source: "user_entered" },
      },
      "op-5",
    );

    expect(structured(result).ok).toBe(true);
    expect(structured(result).replayed).toBe(false);
    const [, , body, options] = mocks.createMoneyPeriod.mock.calls[0];
    expect(body).toMatchObject({
      startDate: "2026-11-09",
      endDate: "2026-11-30",
      opening: {
        amountMinor: 0,
        source: "user_entered",
        cutoffDate: null,
        evidence: null,
        note: null,
      },
    });
    expect(options.surface).toBe("mcp");
    expect(mocks.updateMoneySettings).not.toHaveBeenCalled();
  });

  it("requires both boundaries for creation and an operation id for every write", async () => {
    const h = handlers();
    const missingEnd = await h.updateMoneySettings(
      authInfo(WRITER_PRINCIPAL),
      { operationId: "op-6", startDate: "2026-11-09" },
      "op-6",
    );
    expect(structured(missingEnd).error?.code).toBe("INVALID_ARGUMENT");

    const missingOperation = await h.updateMoneySettings(
      authInfo(WRITER_PRINCIPAL),
      { operationId: "", version: 1, activeDate: "2026-11-10" },
      "",
    );
    expect(structured(missingOperation).error?.code).toBe("INVALID_ARGUMENT");
  });

  it("exposes variance history for a tracking successor with completeness disclosure", async () => {
    mocks.listMoneyRolloverBridges.mockResolvedValue({
      ok: true,
      data: {
        truncated: true,
        bridges: [
          {
            id: "bridge-1",
            sourcePeriodId: "00000000-0000-4000-8000-000000000010",
            destinationPeriodId: PERIOD.id,
            movementId: "00000000-0000-4000-8000-000000000011",
            correctionVersion: 2,
            amountMinor: 500,
            direction: "out",
            bookingDate: "2026-11-20",
            applied: false,
            varianceReason: "verified_opening_excludes_correction",
            createdAt: "2026-12-02T00:00:00.000Z",
          },
        ],
      },
    });
    const h = handlers();

    const denied = await h.moneyRolloverVariances(
      authInfo(WORKSPACE_PRINCIPAL),
      PERIOD.id,
    );
    expect(structured(denied).error?.code).toBe("PERMISSION_DENIED");
    expect(mocks.listMoneyRolloverBridges).not.toHaveBeenCalled();

    const allowed = await h.moneyRolloverVariances(
      authInfo(READER_PRINCIPAL),
      PERIOD.id,
    );
    expect(structured(allowed)).toMatchObject({
      ok: true,
      periodId: PERIOD.id,
      count: 1,
      varianceCount: 1,
      appliedAdjustmentCount: 0,
      complete: false,
      truncated: true,
      bridges: [{ id: "bridge-1", applied: false }],
    });
    expect(structured(allowed).note).toMatch(/Do not treat the list as complete/);
    expect(mocks.listMoneyRolloverBridges).toHaveBeenCalledTimes(1);
  });

  it("surfaces a failed variance read as unavailable, not an empty history", async () => {
    mocks.listMoneyRolloverBridges.mockResolvedValue({
      ok: false,
      code: "unknown",
      errorMessage: "unavailable",
    });
    const result = await handlers().moneyRolloverVariances(
      authInfo(READER_PRINCIPAL),
      PERIOD.id,
    );
    expect(structured(result).ok).toBe(false);
    expect(structured(result).error?.code).toBe("DEPENDENCY_UNAVAILABLE");
  });
});
