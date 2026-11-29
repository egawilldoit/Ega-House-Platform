import {
  getLocalDateInTimezone,
  splitIntervalByLocalDay,
} from "@ega/domain/time-context";

/**
 * Recent-session presentation helpers.
 *
 * History is loaded once on the server for the selected view, then filtered and
 * grouped by the owner's local calendar day. Grouping uses the session start
 * instant in the owner timezone, matching the Timer day windows, so a session
 * is never filed under a different day than the one the owner saw.
 */

export const TIMER_HISTORY_VIEW_VALUES = ["today", "week", "by_task"] as const;

export type TimerHistoryView = (typeof TIMER_HISTORY_VIEW_VALUES)[number];

export const TIMER_HISTORY_VIEW_OPTIONS: ReadonlyArray<{
  value: TimerHistoryView;
  label: string;
}> = [
  { value: "today", label: "Today" },
  { value: "week", label: "This Week" },
  { value: "by_task", label: "By Task" },
];

/**
 * Resolve the session-history view, defaulting to Today.
 *
 * `legacyRange` keeps old #442 links working: the range presets map onto the
 * view that now owns the same window instead of silently falling back to today.
 */
export function parseTimerHistoryView(
  value: string | null | undefined,
  legacyRange?: string | null,
): TimerHistoryView {
  if (TIMER_HISTORY_VIEW_VALUES.includes(value as TimerHistoryView)) {
    return value as TimerHistoryView;
  }
  if (legacyRange === "today") return "today";
  if (legacyRange === "7d") return "week";
  if (legacyRange === "30d" || legacyRange === "all") return "by_task";
  return "today";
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
  /** Effective owner timezone (UTC when the owner has none stored). */
  timezone: string;
  /** Inclusive owner-local first date (`YYYY-MM-DD`). */
  fromDate?: string | null;
  /** Inclusive owner-local last date (`YYYY-MM-DD`). */
  toDate?: string | null;
};

export function filterTimerSessionHistory<T extends FilterableSession>(
  rows: T[],
  filter: TimerSessionFilter,
): T[] {
  return rows.filter((row) => {
    if (filter.project && row.projectName !== filter.project) return false;

    const localDate = getSessionLocalDate(row.startedAt, filter.timezone);
    if (!localDate) return false;
    if (filter.fromDate && localDate < filter.fromDate) return false;
    if (filter.toDate && localDate > filter.toDate) return false;
    return true;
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

type RollupSession = {
  taskId: string;
  taskTitle: string;
  projectName: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  handoffNote: string | null;
};

export type TimerTaskRollup<T extends RollupSession> = {
  taskId: string;
  taskTitle: string;
  projectName: string;
  totalSeconds: number;
  sessionCount: number;
  /** Distinct owner-local days the task actually has tracked time on. */
  dayCount: number;
  /** Earliest and latest active local date, for the span label. */
  firstDate: string | null;
  lastDate: string | null;
  /** Newest non-empty handoff note across the task's blocks. */
  latestHandoffNote: string | null;
  rows: T[];
};

function getSessionLocalDays(row: RollupSession, timezone: string): string[] {
  const startedAtMs = Date.parse(row.startedAt);
  if (!Number.isFinite(startedAtMs)) return [];
  const endedAtMs = row.endedAt ? Date.parse(row.endedAt) : Number.NaN;
  if (Number.isFinite(endedAtMs) && endedAtMs > startedAtMs) {
    return splitIntervalByLocalDay(timezone, startedAtMs, endedAtMs).map(
      (part) => part.dayKey,
    );
  }
  return [getLocalDateInTimezone(new Date(startedAtMs), timezone)];
}

/**
 * Roll completed blocks up under their parent task for the By Task view.
 *
 * A task that spans several days keeps one entry: total time, block count,
 * distinct active days (from the canonical day-split primitive, so a split or
 * unsplit representation reports the same days), and the newest handoff note.
 * Rows stay in the incoming newest-first order for the expandable block list.
 */
export function buildTimerTaskRollups<T extends RollupSession>(
  rows: T[],
  timezone: string,
): TimerTaskRollup<T>[] {
  const rollups = new Map<string, TimerTaskRollup<T>>();
  const daysByTask = new Map<string, Set<string>>();
  const latestNoteMsByTask = new Map<string, number>();

  for (const row of rows) {
    const days = getSessionLocalDays(row, timezone);
    if (days.length === 0) continue;

    let rollup = rollups.get(row.taskId);
    if (!rollup) {
      rollup = {
        taskId: row.taskId,
        taskTitle: row.taskTitle,
        projectName: row.projectName,
        totalSeconds: 0,
        sessionCount: 0,
        dayCount: 0,
        firstDate: null,
        lastDate: null,
        latestHandoffNote: null,
        rows: [],
      };
      rollups.set(row.taskId, rollup);
    }

    rollup.totalSeconds += Math.max(0, Math.floor(row.durationSeconds));
    rollup.sessionCount += 1;
    rollup.rows.push(row);

    const daySet = daysByTask.get(row.taskId) ?? new Set<string>();
    for (const day of days) daySet.add(day);
    daysByTask.set(row.taskId, daySet);

    if (row.handoffNote) {
      const rowEndMs = Date.parse(row.endedAt ?? row.startedAt);
      const previousNoteMs = latestNoteMsByTask.get(row.taskId);
      const rowIsNewer =
        previousNoteMs === undefined ||
        !Number.isFinite(previousNoteMs) ||
        (Number.isFinite(rowEndMs) && rowEndMs >= previousNoteMs);
      if (rowIsNewer) {
        rollup.latestHandoffNote = row.handoffNote;
        latestNoteMsByTask.set(row.taskId, rowEndMs);
      }
    }
  }

  for (const rollup of rollups.values()) {
    const sortedDays = [...(daysByTask.get(rollup.taskId) ?? [])].sort();
    rollup.dayCount = sortedDays.length;
    rollup.firstDate = sortedDays[0] ?? null;
    rollup.lastDate = sortedDays[sortedDays.length - 1] ?? null;
  }

  return [...rollups.values()].sort(
    (left, right) =>
      right.totalSeconds - left.totalSeconds ||
      left.taskTitle.localeCompare(right.taskTitle),
  );
}
