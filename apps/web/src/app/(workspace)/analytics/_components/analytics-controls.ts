export type AnalyticsTab = "work" | "money";
export type WorkRange = "7d" | "30d" | "90d" | "ytd";
export type MoneyMode = "periods" | "calendar";
export type MoneyRange = "3p" | "6p" | "30d" | "90d" | "ytd";
export type AnalyticsRange = WorkRange | MoneyRange;
export type WorkActor = "owner" | "all";

export const WORK_RANGES: readonly { value: WorkRange; label: string }[] = [
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "90d", label: "90D" },
  { value: "ytd", label: "YTD" },
];

export const MONEY_PERIOD_RANGES: readonly { value: MoneyRange; label: string }[] = [
  { value: "3p", label: "3P" },
  { value: "6p", label: "6P" },
];

export const MONEY_CALENDAR_RANGES: readonly { value: MoneyRange; label: string }[] = [
  { value: "30d", label: "30D" },
  { value: "90d", label: "90D" },
  { value: "ytd", label: "YTD" },
];

export const DEFAULT_WORK_RANGE: WorkRange = "30d";
export const DEFAULT_MONEY_MODE: MoneyMode = "periods";
export const DEFAULT_MONEY_PERIOD_RANGE: MoneyRange = "6p";
export const DEFAULT_MONEY_CALENDAR_RANGE: MoneyRange = "30d";
export const DEFAULT_WORK_ACTOR: WorkActor = "owner";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function normalizeAnalyticsTab(value: string | string[] | undefined): AnalyticsTab {
  return firstValue(value) === "money" ? "money" : "work";
}

export function normalizeWorkRange(value: string | string[] | undefined): WorkRange {
  const raw = firstValue(value);
  return WORK_RANGES.some((option) => option.value === raw)
    ? (raw as WorkRange)
    : DEFAULT_WORK_RANGE;
}

export function normalizeWorkActor(value: string | string[] | undefined): WorkActor {
  return firstValue(value) === "all" ? "all" : DEFAULT_WORK_ACTOR;
}

export function normalizeMoneyMode(value: string | string[] | undefined): MoneyMode {
  return firstValue(value) === "calendar" ? "calendar" : DEFAULT_MONEY_MODE;
}

export function normalizeMoneyRange(
  mode: MoneyMode,
  value: string | string[] | undefined,
): MoneyRange {
  const raw = firstValue(value);
  if (mode === "calendar") {
    return MONEY_CALENDAR_RANGES.some((option) => option.value === raw)
      ? (raw as MoneyRange)
      : DEFAULT_MONEY_CALENDAR_RANGE;
  }
  return MONEY_PERIOD_RANGES.some((option) => option.value === raw)
    ? (raw as MoneyRange)
    : DEFAULT_MONEY_PERIOD_RANGE;
}

/** Canonical range for the active tab/mode, with locked defaults. */
export function normalizeAnalyticsRange(
  tab: AnalyticsTab,
  mode: MoneyMode,
  value: string | string[] | undefined,
): AnalyticsRange {
  return tab === "money" ? normalizeMoneyRange(mode, value) : normalizeWorkRange(value);
}
