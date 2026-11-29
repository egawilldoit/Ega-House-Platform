import { addDaysToIsoDate, getLocalDateInTimezone } from "@ega/domain/time-context";

/**
 * Recent-session presentation helpers.
 *
 * History is loaded once on the server (newest-first, capped at 50 rows), then
 * filtered and grouped by the owner's local calendar day. Grouping uses the
 * session start instant in the owner timezone, matching the Timer day windows,
 * so a session is never filed under a different day than the one the owner saw.
 */

export const TIMER_SESSION_RANGE_VALUES = ["all", "today", "7d", "30d"] as const;

export type TimerSessionRange = (typeof TIMER_SESSION_RANGE_VALUES)[number];

export const TIMER_SESSION_RANGE_OPTIONS: ReadonlyArray<{
  value: TimerSessionRange;
  label: string;
}> = [
  { value: "all", label: "All time" },
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
];

export function parseTimerSessionRange(value: string | null | undefined): TimerSessionRange {
  return TIMER_SESSION_RANGE_VALUES.includes(value as TimerSessionRange)
    ? (value as TimerSessionRange)
    : "all";
}

/** Owner-local `YYYY-MM-DD` for a session start, or null for an invalid instant. */
export function getSessionLocalDate(
  startedAt: string,
  timezone: string,
): string | null {
  const startedAtMs = Date.parse(startedAt);
  if (!Number.isFinite(startedAtMs)) return null;
  return getLocalDateInTimezone(new Date(startedAtMs), timezone);
}

type FilterableSession = {
  startedAt: string;
  projectName: string;
};

export type TimerSessionFilter = {
  /** Exact project name, or null for every project. */
  project: string | null;
  range: TimerSessionRange;
  /** Effective owner timezone (UTC when the owner has none stored). */
  timezone: string;
  /** Owner-local today (`YYYY-MM-DD`). */
  today: string;
};

function getRangeStartDate(range: TimerSessionRange, today: string): string | null {
  if (range === "today") return today;
  if (range === "7d") return addDaysToIsoDate(today, -6);
  if (range === "30d") return addDaysToIsoDate(today, -29);
  return null;
}

export function filterTimerSessionHistory<T extends FilterableSession>(
  rows: T[],
  filter: TimerSessionFilter,
): T[] {
  const rangeStart = getRangeStartDate(filter.range, filter.today);

  return rows.filter((row) => {
    if (filter.project && row.projectName !== filter.project) return false;

    const localDate = getSessionLocalDate(row.startedAt, filter.timezone);
    if (!localDate) return false;
    if (!rangeStart) return true;
    return filter.range === "today" ? localDate === rangeStart : localDate >= rangeStart;
  });
}

export type TimerSessionDayGroup<T> = {
  /** Owner-local calendar date (`YYYY-MM-DD`). */
  date: string;
  rows: T[];
  totalSeconds: number;
};

/**
 * Group newest-first history into local calendar days, preserving row order.
 * A session belongs to the day its `startedAt` falls on in the owner timezone.
 */
export function groupTimerSessionsByLocalDay<
  T extends { startedAt: string; durationSeconds: number },
>(rows: T[], timezone: string): TimerSessionDayGroup<T>[] {
  const groups: TimerSessionDayGroup<T>[] = [];
  const groupsByDate = new Map<string, TimerSessionDayGroup<T>>();

  for (const row of rows) {
    // Invalid instants are dropped by `filterTimerSessionHistory` too; regrouping
    // them under a guessed date would surface rows the filter removed.
    const date = getSessionLocalDate(row.startedAt, timezone);
    if (!date) continue;
    let group = groupsByDate.get(date);
    if (!group) {
      group = { date, rows: [], totalSeconds: 0 };
      groupsByDate.set(date, group);
      groups.push(group);
    }
    group.rows.push(row);
    group.totalSeconds += Math.max(0, Math.floor(row.durationSeconds));
  }

  return groups;
}
