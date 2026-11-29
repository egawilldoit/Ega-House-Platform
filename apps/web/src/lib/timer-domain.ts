import { getLocalDateInTimezone } from "@ega/domain/time-context";

/** An open session older than this is probably a forgotten stop. */
export const ACTIVE_TIMER_LONG_RUNNING_THRESHOLD_SECONDS = 3 * 60 * 60;

/**
 * A pause and its matching resume are "clean" only while the owner is still in
 * the same local day and the break is under an hour. Longer or overnight gaps
 * are a fresh start, not a continuation: nothing is left open during the gap,
 * so the new session must begin at `now` and never backdate its start to the
 * previous pause timestamp.
 */
export const TIMER_RESUME_GAP_THRESHOLD_MINUTES = 60;

export type TimerResumeKind = "start" | "resume_same_day" | "restart_after_gap";

/**
 * Classify how a new session relates to the task's previously stopped session.
 *
 * The previous session is already finalized at its stop timestamp by the stop
 * flow. This helper only describes the gap; it never moves either boundary.
 * `restart_after_gap` therefore means "start fresh at now", which is the same
 * durable write as `start` — the distinction is for messaging and tests, not
 * for backdated session blocks.
 */
export function classifyTimerResumeGap(input: {
  nowIso: string;
  previousEndedAtIso: string | null | undefined;
  /** Owner timezone; UTC is used only when the owner has none stored. */
  timezone?: string | null;
}): TimerResumeKind {
  const nowMs = Date.parse(input.nowIso);
  const previousEndMs = input.previousEndedAtIso
    ? Date.parse(input.previousEndedAtIso)
    : Number.NaN;

  if (!Number.isFinite(nowMs) || !Number.isFinite(previousEndMs)) {
    return "start";
  }

  const gapMs = nowMs - previousEndMs;
  if (gapMs < 0) {
    // A future end is not a pause we can resume; starting now is the only
    // boundary that cannot duplicate or overlap recorded time.
    return "start";
  }

  const timezone = input.timezone?.trim() || "UTC";
  const nowDate = getLocalDateInTimezone(new Date(nowMs), timezone);
  const previousDate = getLocalDateInTimezone(new Date(previousEndMs), timezone);
  if (nowDate !== previousDate) {
    return "restart_after_gap";
  }

  return gapMs >= TIMER_RESUME_GAP_THRESHOLD_MINUTES * 60 * 1000
    ? "restart_after_gap"
    : "resume_same_day";
}

export function isActiveTimerLongRunning(elapsedSeconds: number) {
  return elapsedSeconds > ACTIVE_TIMER_LONG_RUNNING_THRESHOLD_SECONDS;
}

/**
 * Canonical shorthand duration parser shared by manual session logging and the
 * quick-task estimate token: "45m", "1h", "1h 30m", "1h30m", "90m", "45min".
 * Returns whole minutes, or null when the input is not a duration. Zero is a
 * valid parse here; callers that need a positive duration must reject it.
 */
export function parseDurationMinutes(value: string | null | undefined) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  const hoursAndMinutes = normalized.match(
    /^(\d+)\s*h(?:\s*(\d+)\s*m(?:in(?:s)?)?)?$/,
  );
  if (hoursAndMinutes) {
    return (
      Number.parseInt(hoursAndMinutes[1] ?? "0", 10) * 60 +
      Number.parseInt(hoursAndMinutes[2] ?? "0", 10)
    );
  }

  const minutesOnly = normalized.match(/^(\d+)\s*(?:m|min|mins)$/);
  if (minutesOnly) {
    return Number.parseInt(minutesOnly[1] ?? "0", 10);
  }

  return null;
}

export function getElapsedDurationSeconds(startedAtIso: string, now = Date.now()) {
  const startedAtMs = new Date(startedAtIso).getTime();

  if (!Number.isFinite(startedAtMs)) {
    return 0;
  }

  return Math.max(0, Math.floor((now - startedAtMs) / 1000));
}

export function formatDurationClock(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;

  return [hours, minutes, seconds]
    .map((value) => value.toString().padStart(2, "0"))
    .join(":");
}

/**
 * Hour/minute clock for low-frequency surfaces such as the browser tab title,
 * where second precision would churn the title without adding information.
 */
export function formatDurationHourMinute(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);

  return [hours, minutes]
    .map((value) => value.toString().padStart(2, "0"))
    .join(":");
}

export function formatTimerDateTime(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}
