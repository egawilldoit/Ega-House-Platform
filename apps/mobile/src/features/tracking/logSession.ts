import {
  addDaysToIsoDate,
  getLocalDateInTimezone,
  getLocalWallTimeParts,
  zonedWallTimeToUtcIso,
} from "@ega/domain/time-context";

export const LOG_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export type LogDayChoice = "today" | "yesterday";

export function isValidLogTime(value: string): boolean {
  return LOG_TIME_PATTERN.test(value.trim());
}

/** Minutes since local midnight, or null for an invalid HH:MM string. */
export function parseLogTime(value: string): number | null {
  const trimmed = value.trim();
  if (!LOG_TIME_PATTERN.test(trimmed)) return null;
  const [hourText, minuteText] = trimmed.split(":");
  const hour = Number(hourText);
  const minute = Number(minuteText);
  return hour * 60 + minute;
}

export function formatLogTime(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hour = Math.floor(normalized / 60);
  const minute = normalized % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Shift an HH:MM input by +/- minutes; invalid text is left unchanged. */
export function shiftLogTime(value: string, deltaMinutes: number): string {
  const minutes = parseLogTime(value);
  if (minutes === null) return value;
  return formatLogTime(minutes + deltaMinutes);
}

export function formatDurationMinutes(minutes: number): string {
  const total = Math.max(0, Math.floor(minutes));
  const hours = Math.floor(total / 60);
  const remaining = total % 60;
  if (hours > 0 && remaining > 0) return `${hours}h ${remaining}m`;
  if (hours > 0) return `${hours}h`;
  return `${remaining}m`;
}

/** Local HH:MM for an ISO instant, used to prefill a gap into the log sheet. */
export function isoToLocalLogTime(iso: string, timezone: string): string | null {
  return getLocalWallTimeParts(iso, timezone)?.time ?? null;
}

export type LogSessionTiming =
  | {
      ok: true;
      date: string;
      startedAt: string;
      endedAt: string;
      durationMinutes: number;
    }
  | { ok: false; error: string };

/**
 * Convert local wall times for Today/Yesterday into UTC ISO instants and
 * validate ordering and "not in the future".
 */
export function buildLogSessionTiming(input: {
  day: LogDayChoice;
  startTime: string;
  endTime: string;
  now: Date;
  timezone: string;
}): LogSessionTiming {
  const start = input.startTime.trim();
  const end = input.endTime.trim();
  if (!isValidLogTime(start) || !isValidLogTime(end)) {
    return { ok: false, error: "Use HH:MM for start and end, e.g. 09:30." };
  }
  const today = getLocalDateInTimezone(input.now, input.timezone);
  const date = input.day === "today" ? today : addDaysToIsoDate(today, -1);

  let startedAt: string;
  let endedAt: string;
  try {
    startedAt = zonedWallTimeToUtcIso({ timezone: input.timezone, date, time: start });
    endedAt = zonedWallTimeToUtcIso({ timezone: input.timezone, date, time: end });
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "That time does not exist on this day.",
    };
  }

  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(endedAt);
  if (!(endMs > startMs)) {
    return { ok: false, error: "End time must be after start time." };
  }
  if (endMs > input.now.getTime()) {
    return { ok: false, error: "End time cannot be in the future." };
  }

  return {
    ok: true,
    date,
    startedAt,
    endedAt,
    durationMinutes: Math.max(1, Math.floor((endMs - startMs) / 60_000)),
  };
}

export type LogSessionValidation =
  | {
      ok: true;
      taskId: string;
      startedAt: string;
      endedAt: string;
      durationMinutes: number;
    }
  | { ok: false; error: string };

export function validateLogSessionForm(input: {
  taskId: string | null;
  day: LogDayChoice;
  startTime: string;
  endTime: string;
  now: Date;
  timezone: string;
}): LogSessionValidation {
  const taskId = input.taskId?.trim() ?? "";
  if (!taskId) return { ok: false, error: "Choose a task." };
  const timing = buildLogSessionTiming(input);
  if (!timing.ok) return timing;
  return {
    ok: true,
    taskId,
    startedAt: timing.startedAt,
    endedAt: timing.endedAt,
    durationMinutes: timing.durationMinutes,
  };
}

/** Preselect the most recently tracked task when it is still an active task. */
export function pickDefaultTaskId(
  taskIds: readonly string[],
  recentTaskId: string | null | undefined,
): string | null {
  if (recentTaskId && taskIds.includes(recentTaskId)) return recentTaskId;
  return null;
}

/** Initial form times when the sheet is opened without a gap prefill. */
export function getDefaultLogTimes(
  now: Date,
  timezone: string,
): { day: LogDayChoice; startTime: string; endTime: string } {
  const parts = getLocalWallTimeParts(now.toISOString(), timezone);
  const minutes = parts ? parseLogTime(parts.time) : null;
  if (minutes !== null && minutes >= 60) {
    return {
      day: "today",
      startTime: formatLogTime(minutes - 60),
      endTime: formatLogTime(minutes),
    };
  }
  return { day: "yesterday", startTime: "09:00", endTime: "10:00" };
}
