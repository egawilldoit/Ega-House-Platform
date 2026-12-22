import {
  addDaysToIsoDate,
  getLocalDateInTimezone,
  getLocalDayWindow,
  zonedWallTimeToUtcIso,
} from "./time-context";

/**
 * Pure rules for "you are not tracking your work": when the owner works, when
 * to nudge, and which part of a work day has no recorded session.
 */
export type WorkSchedule = Readonly<{
  /** ISO weekdays, 1 = Monday … 7 = Sunday. */
  weekdays: readonly number[];
  /** Local 24-hour `HH:MM`. */
  start: string;
  end: string;
  /** Minutes without a running timer before each idle nudge. */
  nudgeMinutes: number;
  /** Minutes a session may run before asking "still working?". */
  longSessionMinutes: number;
}>;

export const DEFAULT_WORK_SCHEDULE: WorkSchedule = Object.freeze({
  weekdays: Object.freeze([1, 2, 3, 4, 5]),
  start: "09:00",
  end: "18:00",
  nudgeMinutes: 45,
  longSessionMinutes: 120,
});

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const MINUTE_MS = 60_000;
const MAX_LONG_SESSION_NUDGES = 3;

function minutesInRange(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 15 && value <= 720
    ? value
    : fallback;
}

/** Restores a stored schedule; any invalid part falls back to its default. */
export function normalizeWorkSchedule(value: unknown): WorkSchedule {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const weekdays = Array.isArray(raw.weekdays)
    ? [...new Set(raw.weekdays.filter((day): day is number =>
        Number.isInteger(day) && (day as number) >= 1 && (day as number) <= 7))].sort()
    : DEFAULT_WORK_SCHEDULE.weekdays;
  const validWindow =
    typeof raw.start === "string" && CLOCK.test(raw.start) &&
    typeof raw.end === "string" && CLOCK.test(raw.end) && raw.start < raw.end;
  return {
    weekdays,
    start: validWindow ? (raw.start as string) : DEFAULT_WORK_SCHEDULE.start,
    end: validWindow ? (raw.end as string) : DEFAULT_WORK_SCHEDULE.end,
    nudgeMinutes: minutesInRange(raw.nudgeMinutes, DEFAULT_WORK_SCHEDULE.nudgeMinutes),
    longSessionMinutes: minutesInRange(raw.longSessionMinutes, DEFAULT_WORK_SCHEDULE.longSessionMinutes),
  };
}

export type TimeWindow = Readonly<{ startIso: string; endIso: string }>;

/** The work window of a local date, or null when it is not a work day. */
export function getWorkWindow(
  date: string,
  timezone: string,
  schedule: WorkSchedule,
): TimeWindow | null {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  if (!schedule.weekdays.includes(weekday)) return null;
  try {
    return {
      startIso: zonedWallTimeToUtcIso({ timezone, date, time: schedule.start }),
      endIso: zonedWallTimeToUtcIso({ timezone, date, time: schedule.end }),
    };
  } catch {
    // A wall time skipped by a DST change does not exist on this date.
    return null;
  }
}

export function isWithinWorkHours(now: Date, timezone: string, schedule: WorkSchedule): boolean {
  const window = getWorkWindow(getLocalDateInTimezone(now, timezone), timezone, schedule);
  return window !== null &&
    now.getTime() >= Date.parse(window.startIso) && now.getTime() < Date.parse(window.endIso);
}

export type TrackedInterval = Readonly<{ startedAt: string; endedAt: string | null }>;
export type UntrackedGap = TimeWindow & Readonly<{ minutes: number }>;

/**
 * Parts of `window` that no session covers, up to `now`. Sessions may overlap,
 * be unsorted, or still be running.
 */
export function findUntrackedGaps(input: Readonly<{
  window: TimeWindow;
  sessions: readonly TrackedInterval[];
  now: Date;
  minGapMinutes?: number;
}>): UntrackedGap[] {
  const nowMs = input.now.getTime();
  const endMs = Math.min(Date.parse(input.window.endIso), nowMs);
  const minMs = (input.minGapMinutes ?? 15) * MINUTE_MS;
  const intervals = input.sessions
    .map((session) => ({
      start: Date.parse(session.startedAt),
      end: session.endedAt === null ? nowMs : Date.parse(session.endedAt),
    }))
    .filter(({ start, end }) => Number.isFinite(start) && Number.isFinite(end) && end > start)
    .sort((left, right) => left.start - right.start);

  const gaps: UntrackedGap[] = [];
  const push = (from: number, to: number) => {
    if (to - from < minMs || to <= from) return;
    gaps.push({
      startIso: new Date(from).toISOString(),
      endIso: new Date(to).toISOString(),
      minutes: Math.floor((to - from) / MINUTE_MS),
    });
  };
  let cursor = Date.parse(input.window.startIso);
  for (const interval of intervals) {
    if (interval.start >= endMs) break;
    push(cursor, Math.min(interval.start, endMs));
    cursor = Math.max(cursor, interval.end);
  }
  push(cursor, endMs);
  return gaps;
}

export type TrackingNudgeKind = "start_day" | "idle" | "long_session" | "end_of_day";
export type TrackingNudge = Readonly<{ kind: TrackingNudgeKind; atIso: string }>;

/**
 * Every future nudge for the next `days` local days. Times derive from the
 * work window and the last stop, never from `now`, so replanning is idempotent
 * and cannot keep postponing the next nudge.
 */
export function planTrackingNudges(input: Readonly<{
  now: Date;
  timezone: string;
  schedule: WorkSchedule;
  activeStartedAt: string | null;
  lastStoppedAt: string | null;
  /** Local dates on which the owner said "not working today". */
  mutedDate?: string | null;
  days?: number;
}>): TrackingNudge[] {
  const nowMs = input.now.getTime();
  const today = getLocalDateInTimezone(input.now, input.timezone);
  const nudges: TrackingNudge[] = [];
  const push = (kind: TrackingNudgeKind, atMs: number) => {
    if (atMs > nowMs) nudges.push({ kind, atIso: new Date(atMs).toISOString() });
  };

  const activeMs = input.activeStartedAt ? Date.parse(input.activeStartedAt) : Number.NaN;
  const running = Number.isFinite(activeMs);
  if (running) {
    const step = input.schedule.longSessionMinutes * MINUTE_MS;
    const first = Math.max(1, Math.floor((nowMs - activeMs) / step) + 1);
    for (let index = 0; index < MAX_LONG_SESSION_NUDGES; index += 1) {
      push("long_session", activeMs + (first + index) * step);
    }
  }

  for (let offset = 0; offset < (input.days ?? 7); offset += 1) {
    const date = addDaysToIsoDate(today, offset);
    if (date === input.mutedDate) continue;
    const window = getWorkWindow(date, input.timezone, input.schedule);
    if (!window) continue;
    const startMs = Date.parse(window.startIso);
    const endMs = Date.parse(window.endIso);
    if (!(running && offset === 0)) {
      push("start_day", startMs);
      const stoppedMs = input.lastStoppedAt ? Date.parse(input.lastStoppedAt) : Number.NaN;
      const base = Number.isFinite(stoppedMs) ? Math.max(startMs, stoppedMs) : startMs;
      const step = input.schedule.nudgeMinutes * MINUTE_MS;
      for (let at = base + step; at < endMs; at += step) push("idle", at);
    }
    push("end_of_day", endMs);
  }
  return nudges.sort((left, right) => left.atIso.localeCompare(right.atIso));
}

/** UTC bounds of the local day containing `now`, for loading its sessions. */
export function getTrackingDay(now: Date, timezone: string): TimeWindow & Readonly<{ date: string }> {
  const date = getLocalDateInTimezone(now, timezone);
  const window = getLocalDayWindow(timezone, date);
  return { date, startIso: window.startUtcIso, endIso: window.endUtcIso };
}
