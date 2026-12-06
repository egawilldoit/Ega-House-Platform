export type AnalyticsTab = "work" | "money";
export type WorkRange = "7D" | "30D" | "90D" | "YTD";
export type MoneyRange = "periods" | "30D" | "90D" | "YTD";
export type AnalyticsRange = WorkRange | MoneyRange;

export const WORK_RANGES: readonly { value: WorkRange; label: string }[] = [
  { value: "7D", label: "7D" },
  { value: "30D", label: "30D" },
  { value: "90D", label: "90D" },
  { value: "YTD", label: "YTD" },
];

export const MONEY_RANGES: readonly { value: MoneyRange; label: string }[] = [
  { value: "periods", label: "Periods" },
  { value: "30D", label: "30D" },
  { value: "90D", label: "90D" },
  { value: "YTD", label: "YTD" },
];

export const DEFAULT_WORK_RANGE: WorkRange = "30D";
export const DEFAULT_MONEY_RANGE: MoneyRange = "periods";

export function normalizeAnalyticsTab(value: string | string[] | undefined): AnalyticsTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "money" ? "money" : "work";
}

export function normalizeAnalyticsRange(
  tab: AnalyticsTab,
  value: string | string[] | undefined,
): AnalyticsRange {
  const raw = Array.isArray(value) ? value[0] : value;
  if (tab === "money") {
    return MONEY_RANGES.some((option) => option.value === raw)
      ? (raw as MoneyRange)
      : DEFAULT_MONEY_RANGE;
  }
  return WORK_RANGES.some((option) => option.value === raw)
    ? (raw as WorkRange)
    : DEFAULT_WORK_RANGE;
}
