import type { McpMoneyCreateInput } from "./expense-handlers";

export type MoneyExpenseBatchInput = {
  operationId: string;
  occurredAt: string;
  purchases: Array<Omit<McpMoneyCreateInput, "operationId" | "occurredAt" | "idempotencyKey" | "category" | "paymentMethod"> & {
    category: string;
    paymentMethod?: string | null;
  }>;
};

export type MoneyPurchasePreviewInput = { amountMinor: number };
export type MoneyChargeMatchInput = { amountMinor: number; bookingDate: string; merchant?: string };
export type MoneyReconciliationInput = { observedTotalMinor: number; limit?: number };

export type MoneyMonthlySummary = {
  currency: "MAD";
  periodId: string | null;
  cutoffDate: string | null;
  currentTotalMinor: number | null;
  remainingPlannedCostsMinor: number | null;
  savingsGoalMinor: number | null;
  flexibleSpendingMinor: number | null;
};
