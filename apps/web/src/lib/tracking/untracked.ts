import {
  getLocalDateInTimezone,
  getLocalWallTimeParts,
  isValidIANATimeZone,
} from "@ega/domain/time-context";
import {
  findUntrackedGaps,
  getWorkWindow,
  type TrackedInterval,
  type WorkSchedule,
} from "@ega/domain/tracking";

export type UntrackedGapItem = Readonly<{
  startIso: string;
  endIso: string;
  minutes: number;
  /** Owner-local date and HH:MM wall times used to prefill manual entry. */
  date: string;
  startTime: string;
  endTime: string;
}>;

export type UntrackedTodayState =
  | Readonly<{ visible: false; date: string | null }>
  | Readonly<{ visible: true; date: string; gaps: readonly UntrackedGapItem[] }>;

export const DEFAULT_UNTRACKED_MIN_GAP_MINUTES = 15;

/**
 * Today's untracked work-hour gaps from the owner's work schedule and today's
 * sessions. Hidden on non-work days or when the timezone is unavailable.
 */
export function getUntrackedTodayState(input: Readonly<{
  now: Date;
  timezone: string | null | undefined;
  schedule: WorkSchedule;
  sessions: readonly TrackedInterval[];
  minGapMinutes?: number;
}>): UntrackedTodayState {
  const timezone = input.timezone;
  if (!timezone || !isValidIANATimeZone(timezone)) {
    return { visible: false, date: null };
  }
  const nowMs = input.now.getTime();
  if (!Number.isFinite(nowMs)) return { visible: false, date: null };

  let date: string;
  try {
    date = getLocalDateInTimezone(input.now, timezone);
  } catch {
    return { visible: false, date: null };
  }

  const window = getWorkWindow(date, timezone, input.schedule);
  if (!window) return { visible: false, date };

  const gaps = findUntrackedGaps({
    window,
    sessions: input.sessions,
    now: input.now,
    minGapMinutes: input.minGapMinutes ?? DEFAULT_UNTRACKED_MIN_GAP_MINUTES,
  });

  return {
    visible: true,
    date,
    gaps: gaps.map((gap) => {
      const start = getLocalWallTimeParts(gap.startIso, timezone);
      const end = getLocalWallTimeParts(gap.endIso, timezone);
      return {
        ...gap,
        date,
        startTime: start?.time ?? "",
        endTime: end?.time ?? "",
      };
    }),
  };
}
