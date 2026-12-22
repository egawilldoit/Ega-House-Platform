import type { AuthInfo, CallToolResult } from "@modelcontextprotocol/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createAuthenticatedActor,
  resolveTimeContext,
  type TimerSessionRecord,
} from "@ega/application";
import { addDaysToIsoDate, getLocalDayWindow, isIsoDate, isValidIANATimeZone } from "@ega/domain/time-context";
import {
  DEFAULT_WORK_SCHEDULE,
  findUntrackedGaps,
  getWorkWindow,
  normalizeWorkSchedule,
  type WorkSchedule,
} from "@ega/domain/tracking";
import { SupabaseTimeContextRepository, SupabaseTimerSessionRepository } from "@ega/data-access";
import type { McpDatabase } from "./mcp-database.types";
import { McpToolAuthorizationError, requireMcpPermission } from "./tool-authorization";

export type McpTimerListInput = Readonly<{
  limit?: number; includeClosed?: boolean; from?: string; to?: string;
  timezone?: string; projectId?: string; taskId?: string;
}>;

export type McpFindUntrackedTimeInput = Readonly<{
  from?: string;
  to?: string;
  workStart?: string;
  workEnd?: string;
  weekdays?: readonly number[];
  minGapMinutes?: number;
  timezone?: string;
}>;

export type McpUntrackedTimeGap = Readonly<{
  startedAt: string;
  endedAt: string;
  minutes: number;
}>;

export type McpUntrackedTimeDay = Readonly<{
  date: string;
  isWorkDay: boolean;
  trackedMinutes: number;
  gaps: readonly McpUntrackedTimeGap[];
}>;

const CLOCK_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_UNTRACKED_RANGE_DAYS = 31;
/** High enough for a month of ordinary work; reaching it fails closed below. */
export const UNTRACKED_TIME_SESSION_LIMIT = 500;

function validateFindUntrackedTimeInput(input: McpFindUntrackedTimeInput): string | null {
  if (input.from !== undefined && !isIsoDate(input.from)) {
    return "from must be a real calendar date in YYYY-MM-DD form.";
  }
  if (input.to !== undefined && !isIsoDate(input.to)) {
    return "to must be a real calendar date in YYYY-MM-DD form.";
  }
  if (input.from && input.to && input.from > input.to) {
    return "from must not be after to.";
  }
  if (
    input.from !== undefined
    && input.to !== undefined
    && inclusiveDayCount(input.from, input.to) > MAX_UNTRACKED_RANGE_DAYS
  ) {
    return "from and to must cover at most 31 days.";
  }
  if (input.timezone !== undefined && !isValidIANATimeZone(input.timezone)) {
    return "timezone must be a valid IANA timezone.";
  }
  if ((input.workStart === undefined) !== (input.workEnd === undefined)) {
    return "workStart and workEnd must be supplied together.";
  }
  if (input.workStart !== undefined && input.workEnd !== undefined) {
    if (!CLOCK_TIME_PATTERN.test(input.workStart) || !CLOCK_TIME_PATTERN.test(input.workEnd)) {
      return "workStart and workEnd must use HH:MM in 24-hour time.";
    }
    if (input.workStart >= input.workEnd) {
      return "workStart must be before workEnd.";
    }
  }
  if (
    input.weekdays !== undefined
    && (
      !Array.isArray(input.weekdays)
      || input.weekdays.length === 0
      || input.weekdays.length > 7
      || input.weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
    )
  ) {
    return "weekdays must be ISO weekday numbers from 1 (Monday) to 7 (Sunday).";
  }
  if (
    input.minGapMinutes !== undefined
    && (!Number.isInteger(input.minGapMinutes) || input.minGapMinutes < 5 || input.minGapMinutes > 480)
  ) {
    return "minGapMinutes must be an integer between 5 and 480.";
  }
  return null;
}

function inclusiveDayCount(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000,
  ) + 1;
}

/** Union of session time clipped inside [startMs, endMs), never double counted. */
function trackedMinutesInsideWindow(
  sessions: readonly Readonly<{ startedAt: string; endedAt: string | null }>[],
  startMs: number,
  endMs: number,
  nowMs: number,
): number {
  if (!(endMs > startMs)) return 0;
  const intervals = sessions
    .map((session) => ({
      start: Date.parse(session.startedAt),
      end: session.endedAt === null ? nowMs : Date.parse(session.endedAt),
    }))
    .filter(({ start, end }) => Number.isFinite(start) && Number.isFinite(end) && end > start)
    .map(({ start, end }) => ({ start: Math.max(start, startMs), end: Math.min(end, endMs) }))
    .filter(({ start, end }) => end > start)
    .sort((left, right) => left.start - right.start);
  let totalMs = 0;
  let currentStart: number | null = null;
  let currentEnd = 0;
  for (const interval of intervals) {
    if (currentStart === null) {
      currentStart = interval.start;
      currentEnd = interval.end;
    } else if (interval.start <= currentEnd) {
      currentEnd = Math.max(currentEnd, interval.end);
    } else {
      totalMs += currentEnd - currentStart;
      currentStart = interval.start;
      currentEnd = interval.end;
    }
  }
  if (currentStart !== null) totalMs += currentEnd - currentStart;
  return Math.floor(totalMs / 60_000);
}

function errorResult(payload: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
    isError: true,
  };
}

function successResult(payload: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

export async function listTimerHistory(
  createClient: (accessToken: string) => SupabaseClient<McpDatabase>,
  authInfo: AuthInfo | undefined,
  input: McpTimerListInput = {},
): Promise<CallToolResult> {
  const result = (payload: Record<string, unknown>, isError = false): CallToolResult => ({
    content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload,
    ...(isError ? { isError: true } : {}),
  });
  const failure = (code: string, message: string) => result({ ok: false, error: { code, message } }, true);
  try {
    const principal = requireMcpPermission(authInfo, "timer.read");
    const actor = createAuthenticatedActor(principal.ownerUserId);
    const limit = input.limit ?? 25;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200
      || (input.from !== undefined && !isIsoDate(input.from))
      || (input.to !== undefined && !isIsoDate(input.to))
      || (input.from && input.to && input.from > input.to)
      || (input.timezone !== undefined && !isValidIANATimeZone(input.timezone))) {
      return failure("INVALID_ARGUMENT", "Choose valid dates, timezone, and limit (1–200); from must not be after to.");
    }
    const client = createClient(authInfo!.token);
    let timezone = input.timezone;
    if (input.from || input.to) {
      const context = await resolveTimeContext(actor, new SupabaseTimeContextRepository(client), { requestedTimezone: timezone });
      if (!context.ok) return failure("DEPENDENCY_UNAVAILABLE", "EGA House time context is temporarily unavailable.");
      timezone = context.data.timezone;
    }
    const includeClosed = input.includeClosed ?? Boolean(input.from || input.to);
    const sessionsResult = await new SupabaseTimerSessionRepository(client).listSessions(actor, {
      limit, includeClosed,
      ...(input.from ? { startUtcIso: getLocalDayWindow(timezone!, input.from).startUtcIso } : {}),
      ...(input.to ? { endUtcIso: getLocalDayWindow(timezone!, input.to).endUtcIso } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
    });
    if (!sessionsResult.ok) return failure("DEPENDENCY_UNAVAILABLE", "EGA House data is temporarily unavailable.");
    const sessions = [...new Map(sessionsResult.value.map((session) => [session.id, session])).values()].slice(0, limit);
    return result({ ok: true, sessions, count: sessions.length, limit,
      filters: { ...input, limit, includeClosed, ...(timezone ? { timezone } : {}) } });
  } catch (error) {
    if (error instanceof McpToolAuthorizationError) return failure(error.code, error.message);
    return failure("DEPENDENCY_UNAVAILABLE", "EGA House data is temporarily unavailable.");
  }
}

/**
 * Find untracked gaps in the owner's work hours. The server does not store the
 * owner's schedule, so omitted work hours/weekdays use shared EGA defaults and
 * the output says so explicitly.
 */
export async function findUntrackedTime(
  createClient: (accessToken: string) => SupabaseClient<McpDatabase>,
  authInfo: AuthInfo | undefined,
  input: McpFindUntrackedTimeInput = {},
  options: Readonly<{ now?: Date }> = {},
): Promise<CallToolResult> {
  const failure = (code: string, message: string) =>
    errorResult({ ok: false, error: { code, message } });
  try {
    const principal = requireMcpPermission(authInfo, "timer.read");
    const invalid = validateFindUntrackedTimeInput(input);
    if (invalid) return failure("INVALID_ARGUMENT", invalid);
    const now = options.now ?? new Date();
    if (Number.isNaN(now.getTime())) {
      return failure("DEPENDENCY_UNAVAILABLE", "EGA House time context is temporarily unavailable.");
    }
    const actor = createAuthenticatedActor(principal.ownerUserId);
    const client = createClient(authInfo!.token);
    const context = await resolveTimeContext(
      actor,
      new SupabaseTimeContextRepository(client),
      { requestedTimezone: input.timezone, now },
    );
    if (!context.ok) {
      return failure("DEPENDENCY_UNAVAILABLE", "EGA House time context is temporarily unavailable.");
    }
    const timezone = context.data.timezone;
    const today = context.data.localDate;
    const from = input.from ?? today;
    const to = input.to ?? today;
    if (to < from) return failure("INVALID_ARGUMENT", "from must not be after to.");
    const dayCount = inclusiveDayCount(from, to);
    if (dayCount > MAX_UNTRACKED_RANGE_DAYS) {
      return failure("INVALID_ARGUMENT", "from and to must cover at most 31 days.");
    }

    const minGapMinutes = input.minGapMinutes ?? 15;
    const workHoursAreDefault = input.workStart === undefined;
    const weekdaysAreDefault = input.weekdays === undefined;
    const schedule: WorkSchedule = normalizeWorkSchedule({
      start: input.workStart ?? DEFAULT_WORK_SCHEDULE.start,
      end: input.workEnd ?? DEFAULT_WORK_SCHEDULE.end,
      weekdays: input.weekdays ?? DEFAULT_WORK_SCHEDULE.weekdays,
    });
    const scheduleNote = [
      workHoursAreDefault
        ? `Work hours ${schedule.start}-${schedule.end} are defaults because the server does not store the owner's work hours.`
        : `Work hours ${schedule.start}-${schedule.end} were supplied in this request; the server does not store the owner's work hours.`,
      ...(weekdaysAreDefault ? ["Workdays default to Monday-Friday."] : []),
    ].join(" ");

    const repository = new SupabaseTimerSessionRepository(client);
    const sessionsResult = await repository.listSessions(actor, {
      limit: UNTRACKED_TIME_SESSION_LIMIT,
      includeClosed: true,
      startUtcIso: getLocalDayWindow(timezone, from).startUtcIso,
      endUtcIso: getLocalDayWindow(timezone, to).endUtcIso,
    });
    if (!sessionsResult.ok) {
      return failure("DEPENDENCY_UNAVAILABLE", "EGA House data is temporarily unavailable.");
    }
    if (sessionsResult.value.length >= UNTRACKED_TIME_SESSION_LIMIT) {
      return failure(
        "INVALID_ARGUMENT",
        "Too many timer sessions in this date range to find untracked time reliably; choose a shorter date range.",
      );
    }
    const sessions: readonly TimerSessionRecord[] = [
      ...new Map(sessionsResult.value.map((session) => [session.id, session])).values(),
    ];

    // Running state must not depend on the requested date range: an open
    // session that started outside [from, to] still makes the timer running.
    const openResult = await repository.listOpenSessions(actor);
    if (!openResult.ok) {
      return failure("DEPENDENCY_UNAVAILABLE", "EGA House data is temporarily unavailable.");
    }
    const activeSession = openResult.value[0] ?? null;

    const intervals = sessions.map((session) => ({
      startedAt: session.startedAt,
      endedAt: session.endedAt,
    }));
    const nowMs = now.getTime();
    const days: McpUntrackedTimeDay[] = [];
    let totalUntrackedMinutes = 0;
    for (let offset = 0; offset < dayCount; offset += 1) {
      const date = addDaysToIsoDate(from, offset);
      const window = getWorkWindow(date, timezone, schedule);
      if (!window) {
        days.push({ date, isWorkDay: false, trackedMinutes: 0, gaps: [] });
        continue;
      }
      const gaps = findUntrackedGaps({
        window,
        sessions: intervals,
        now,
        minGapMinutes,
      }).map((gap) => ({
        startedAt: gap.startIso,
        endedAt: gap.endIso,
        minutes: gap.minutes,
      }));
      totalUntrackedMinutes += gaps.reduce((sum, gap) => sum + gap.minutes, 0);
      const trackedMinutes = trackedMinutesInsideWindow(
        intervals,
        Date.parse(window.startIso),
        Math.min(Date.parse(window.endIso), nowMs),
        nowMs,
      );
      days.push({ date, isWorkDay: true, trackedMinutes, gaps });
    }

    return successResult({
      ok: true,
      timezone,
      from,
      to,
      schedule: {
        start: schedule.start,
        end: schedule.end,
        weekdays: [...schedule.weekdays],
        workHoursAreDefault,
        weekdaysAreDefault,
      },
      scheduleNote,
      minGapMinutes,
      days,
      totalUntrackedMinutes,
      timerRunning: activeSession !== null,
      activeTimer: activeSession
        ? {
            sessionId: activeSession.id,
            taskId: activeSession.taskId,
            startedAt: activeSession.startedAt,
          }
        : null,
    });
  } catch (error) {
    if (error instanceof McpToolAuthorizationError) {
      return failure(error.code, error.message);
    }
    return failure("DEPENDENCY_UNAVAILABLE", "EGA House data is temporarily unavailable.");
  }
}
