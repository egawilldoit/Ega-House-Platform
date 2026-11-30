import type { MoneyLedgerRow } from "@ega/domain/money";
import { projectMoneyWorkbook } from "@ega/domain/money-workbook";
import type { AuthenticatedActor } from "../auth/actor";
import type { RepositoryResult } from "../shared/result";
import type { MoneyState } from "./periods";
import type { MoneyCurrentReserveProjection } from "./summary";

export async function getMoneyWorkbook(
  actor: AuthenticatedActor,
  ledger: {
    readLedgerSnapshot(
      actor: AuthenticatedActor,
      query: { from: string; to: string; kind: "expense" },
      maxRows: number,
    ): Promise<RepositoryResult<{ rows: MoneyLedgerRow[]; count: number }>>;
  },
  state: MoneyState,
  reserveRead: MoneyCurrentReserveProjection | null | Promise<MoneyCurrentReserveProjection | null>,
) {
  const period = state.period;
  if (!period) return null;
  const cutoff = state.dateResolution.projectionCutoffDate;
  const [ledgerRead, reserve] = await Promise.all([
    cutoff >= period.startDate && cutoff <= state.localToday
      ? ledger.readLedgerSnapshot(actor, {
          from: period.startDate, to: cutoff, kind: "expense",
        }, 50_000).catch(() => null)
      : null,
    reserveRead,
  ]);
  const reference = reserve?.dailyReference;
  return projectMoneyWorkbook({
    startDate: period.startDate,
    endDate: period.endDate,
    cutoff,
    localToday: state.localToday,
    movements: ledgerRead?.ok && ledgerRead.value.count === ledgerRead.value.rows.length
      ? ledgerRead.value.rows
      : null,
    closes: state.recentCloses,
    currentReference: reference?.available && reference.allowanceAvailable &&
      (reference.date === state.localToday || reference.basis === "day_start_baseline") ? reference : null,
    safeFlexibleMinor: reserve?.available && reserve.cutoffDate === cutoff
      ? reserve.reserves.safeFlexibleMinor : undefined,
    savings: reserve?.available ? {
      fundedMinor: reserve.reserves.fundedSavingsMinor,
      targetMinor: reserve.reserves.savingsTargetMinor,
    } : null,
  });
}

export type MoneyWorkbook = NonNullable<Awaited<ReturnType<typeof getMoneyWorkbook>>>;
