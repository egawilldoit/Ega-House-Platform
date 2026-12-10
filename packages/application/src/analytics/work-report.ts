import {
  addDaysToIsoDate,
  getLocalDateInTimezone,
  getLocalDayWindow,
  isValidIANATimeZone,
  splitIntervalByLocalDay,
} from "@ega/domain/time-context";
import { isTaskCompletedStatus, type PersonalOperations } from "@ega/domain";

import type { AuthenticatedActor } from "../auth/actor";
import {
  applicationFailure,
  applicationSuccess,
  type ApplicationResult,
} from "../shared/result";
import {
  resolveEffectiveTimezone,
  type TimeContextRepository,
} from "../shared/time-context";
import {
  aggregateEstimateVsActual,
  type EstimateVsActualAggregate,
} from "../timer/tracked-time";
import { calculateWorkTargetProgress } from "../work-targets/progress";
import type {
  CustomDateRange,
  WorkActorFilter,
  WorkAnalyticsData,
  WorkAnalyticsQuery,
  WorkAnalyticsRepository,
  WorkBlockRow,
  WorkDrilldownQuery,
  WorkDrilldownRow,
  WorkDrilldownSlice,
  WorkDrilldownSliceQuery,
  WorkLocalWindow,
  WorkRange,
  WorkReferenceRow,
  WorkSessionRow,
} from "./ports";
import { validateCustomDateRange, WORK_DRILLDOWN_MAX_LIMIT } from "./ports";

/**
 * Work analytics report builder — pure single-pass aggregation.
 *
 * Owner: @ega/application. Canonical rules:
 * - Local windows/days come only from @ega/domain/time-context
 *   (`getLocalDayWindow`, `splitIntervalByLocalDay`, wall-time parts).
 * - Open sessions are provisional evidence for the current local day only:
 *   their effective start is clipped to today's local midnight, so they can
 *   never paint historical days.
 * - Historical completions come from append-only task_status_events rows
 *   supplied in `data.statusEvents`, never from tasks.
 * DTOs carry aggregates only — never raw session arrays.
 */

export const DEEP_WORK_MIN_SECONDS = 1800;

export type WorkReportInput = Readonly<{
  range?: WorkRange;
  actor?: WorkActorFilter;
  timezone?: string;
  now?: Date;
  /** Inclusive owner-local custom bounds; both or neither, max 366 days. */
  from?: string;
  to?: string;
  /**
   * When `false`, the adapter skips `daily_checkins` (MCP workspace-only
   * tokens lack that access). Defaults to true.
   */
  includeCheckins?: boolean;
  /** When supplied, daily targets/pace reuse work-targets progress. */
  personalOperations?: PersonalOperations | null;
}>;

export type WorkDrilldownInput = Readonly<{
  range?: WorkRange;
  actor?: WorkActorFilter;
  timezone?: string;
  now?: Date;
  from?: string;
  to?: string;
  includeCheckins?: boolean;
  drilldown: WorkDrilldownQuery;
  detailLimit?: number;
}>;

export type WorkWindowBucket = Readonly<{
  startDate: string;
  endDateExclusive: string;
  startUtcIso: string;
  endUtcIso: string;
}>;

export type WorkFocusBlock = Readonly<{
  totalTrackedSeconds: number;
  previousTotalTrackedSeconds: number;
  deltaSeconds: number;
  deltaPercent: number | null;
  activeDays: number;
  dayCount: number;
  dailyAverageSeconds: number;
  dailyAveragePerActiveDaySeconds: number;
  /** Sum of configured daily targets over elapsed days; null without targets. */
  targetSecondsElapsed: number | null;
  /** total / targetElapsed * 100; null without targets or zero target. */
  targetPacePercent: number | null;
  deepWorkSeconds: number;
  fragmentedSeconds: number;
  deepWorkRatioPercent: number | null;
  sessionCount: number;
  previousSessionCount: number;
}>;

export type WorkDailyBucket = Readonly<{
  date: string;
  /** 0 = Monday .. 6 = Sunday */
  dayOfWeek: number;
  trackedSeconds: number;
  targetSeconds: number | null;
}>;

export type WorkWeeklyBucket = Readonly<{
  weekStart: string;
  trackedSeconds: number;
  targetSeconds: number | null;
}>;

export type WorkAllocationRow = Readonly<{
  id: string;
  label: string;
  trackedSeconds: number;
  previousTrackedSeconds: number;
  deltaSeconds: number;
  deltaPercent: number | null;
  sharePercent: number;
  sessionCount: number;
}>;

export type WorkPlanVsReality = Readonly<{
  coreBlocks: Readonly<{
    total: number;
    completed: number;
    skipped: number;
    planned: number;
    active: number;
    adherencePercent: number | null;
    budgetMinutes: number;
    actualTrackedMinutes: number;
  }>;
  estimateAccuracy: EstimateVsActualAggregate;
}>;

export type WorkThroughput = Readonly<{
  tasksCompleted: number;
  previousTasksCompleted: number;
  tasksCreated: number;
  previousTasksCreated: number;
  completedWithDueDate: number;
  onTimeCompletions: number;
  onTimeRatePercent: number | null;
  blockedTaskCount: number;
  checkins: Readonly<{
    count: number;
    totalOvertimeMinutes: number;
    overtimeReasonCounts: readonly Readonly<{ reason: string; count: number }>[];
    totalPersonalMinutes: number;
    averagePersonalMinutes: number | null;
  }>;
}>;

export type WorkAnalyticsReport = Readonly<{
  range: WorkRange;
  actor: WorkActorFilter;
  timezone: string;
  localToday: string;
  generatedAtIso: string;
  window: WorkWindowBucket & Readonly<{ dayCount: number }>;
  previousWindow: WorkWindowBucket;
  focus: WorkFocusBlock;
  dailySeries: readonly WorkDailyBucket[];
  weeklySeries: readonly WorkWeeklyBucket[];
  /** 7 rows (Mon..Sun) × 24 hours of tracked minutes in local time. */
  timingMatrixMinutes: readonly (readonly number[])[];
  allocation: Readonly<{
    projects: readonly WorkAllocationRow[];
    goals: readonly WorkAllocationRow[];
    areas: readonly WorkAllocationRow[];
  }>;
  planVsReality: WorkPlanVsReality;
  throughput: WorkThroughput;
}>;

function validTimezone(timezone: string | undefined): string {
  return timezone && isValidIANATimeZone(timezone) ? timezone : "UTC";
}

function daysBetweenInclusive(startDate: string, localToday: string): number {
  const toMs = (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    return Date.UTC(y ?? 1970, (m ?? 1) - 1, day ?? 1);
  };
  return Math.floor((toMs(localToday) - toMs(startDate)) / 86400000) + 1;
}

export function resolveWorkWindow(
  range: WorkRange,
  actor: WorkActorFilter,
  timezone: string,
  now: Date,
  custom?: CustomDateRange | null,
): WorkLocalWindow {
  const tz = validTimezone(timezone);
  const localToday = getLocalDateInTimezone(now, tz);
  if (custom) {
    const dayCount = daysBetweenInclusive(custom.from, custom.to);
    const startDate = custom.from;
    const endDateExclusive = addDaysToIsoDate(custom.to, 1);
    const previousStartDate = addDaysToIsoDate(custom.from, -dayCount);
    const startUtcIso = getLocalDayWindow(tz, startDate).startUtcIso;
    return {
      range: "custom",
      actor,
      timezone: tz,
      localToday,
      startDate,
      endDateExclusive,
      // Day after `to` starts at its local window end — DST-safe via the
      // canonical domain day window.
      startUtcIso,
      endUtcIso: getLocalDayWindow(tz, custom.to).endUtcIso,
      previousStartDate,
      previousEndDateExclusive: startDate,
      previousStartUtcIso: getLocalDayWindow(tz, previousStartDate).startUtcIso,
      previousEndUtcIso: startUtcIso,
      dayCount,
      from: custom.from,
      to: custom.to,
    };
  }
  let startDate: string;
  let dayCount: number;
  if (range === "ytd") {
    startDate = `${localToday.slice(0, 4)}-01-01`;
    dayCount = daysBetweenInclusive(startDate, localToday);
  } else {
    dayCount = range === "7d" ? 7 : range === "90d" ? 90 : 30;
    startDate = addDaysToIsoDate(localToday, -(dayCount - 1));
  }
  const endDateExclusive = addDaysToIsoDate(localToday, 1);
  const previousStartDate = addDaysToIsoDate(startDate, -dayCount);
  const startUtcIso = getLocalDayWindow(tz, startDate).startUtcIso;
  return {
    range,
    actor,
    timezone: tz,
    localToday,
    startDate,
    endDateExclusive,
    startUtcIso,
    endUtcIso: getLocalDayWindow(tz, localToday).endUtcIso,
    previousStartDate,
    previousEndDateExclusive: startDate,
    previousStartUtcIso: getLocalDayWindow(tz, previousStartDate).startUtcIso,
    previousEndUtcIso: startUtcIso,
    dayCount,
  };
}

export function workWindowQuery(
  window: WorkLocalWindow,
  nowIso: string,
  options: Readonly<{ includeCheckins?: boolean }> = {},
): WorkAnalyticsQuery {
  return {
    range: window.range,
    actor: window.actor,
    timezone: window.timezone,
    startUtcIso: window.startUtcIso,
    endUtcIso: window.endUtcIso,
    previousStartUtcIso: window.previousStartUtcIso,
    startDate: window.startDate,
    endDateExclusive: window.endDateExclusive,
    nowIso,
    ...(window.from !== undefined && window.to !== undefined
      ? { from: window.from, to: window.to }
      : {}),
    ...(options.includeCheckins !== undefined ? { includeCheckins: options.includeCheckins } : {}),
  };
}

function weekdayOfLocalDate(localDate: string): number {
  const [y, m, d] = localDate.split("-").map(Number);
  const utcDay = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  return (utcDay + 6) % 7;
}

// Cached Intl formatters: domain helpers construct formatters per call,
// which is prohibitive inside a 5000-session single pass. Semantics are
// identical (same locale/options as @ega/domain/time-context); day-boundary
// math still comes from the canonical getLocalDayWindow/splitter.
const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const timeFormatterCache = new Map<string, Intl.DateTimeFormat>();
const dayWindowCache = new Map<string, ReturnType<typeof getLocalDayWindow>>();

function cachedLocalDate(ms: number, timezone: string): string {
  let formatter = dateFormatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dateFormatterCache.set(timezone, formatter);
  }
  const parts = formatter.formatToParts(new Date(ms));
  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function cachedDayWindow(timezone: string, localDate: string): ReturnType<typeof getLocalDayWindow> {
  const key = `${timezone}|${localDate}`;
  let window = dayWindowCache.get(key);
  if (!window) {
    window = getLocalDayWindow(timezone, localDate);
    dayWindowCache.set(key, window);
  }
  return window;
}

function cachedWallParts(ms: number, timezone: string): { date: string; hour: number; minute: number } {
  let formatter = timeFormatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    timeFormatterCache.set(timezone, formatter);
  }
  const parts = formatter.formatToParts(new Date(ms));
  const hourRaw = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "00");
  return { date: cachedLocalDate(ms, timezone), hour: Number(hourRaw === "24" ? "00" : hourRaw), minute };
}

/** Split an interval into owner-local hour-of-week segments. */
export function splitSessionByLocalHour(
  timezone: string,
  startMs: number,
  endMs: number,
): Array<{ dayOfWeek: number; hour: number; seconds: number }> {
  const segments: Array<{ dayOfWeek: number; hour: number; seconds: number }> = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const parts = cachedWallParts(cursor, timezone);
    const intoHourSeconds = parts.minute * 60 + Math.floor((cursor % 60000) / 1000);
    const toNextHour = 3600 - intoHourSeconds;
    const stepMs = Math.min(endMs - cursor, Math.max(1000, toNextHour * 1000));
    const seconds = Math.floor(stepMs / 1000);
    if (seconds > 0) {
      segments.push({ dayOfWeek: weekdayOfLocalDate(parts.date), hour: parts.hour, seconds });
    }
    cursor += stepMs;
  }
  return segments;
}

type EffectiveInterval = Readonly<{ startMs: number; endMs: number; fullSeconds: number; open: boolean }>;

/**
 * Effective interval for a session under the canonical open-session policy:
 * open sessions count only from today's local midnight (current day only).
 */
function effectiveInterval(
  session: WorkSessionRow,
  window: WorkLocalWindow,
  nowMs: number,
  todayStartMs?: number,
): EffectiveInterval | null {
  const startMs = Date.parse(session.startedAtIso);
  if (!Number.isFinite(startMs)) return null;
  if (session.endedAtIso === null) {
    const todayStart =
      todayStartMs ??
      Date.parse(getLocalDayWindow(window.timezone, window.localToday).startUtcIso);
    const clippedStart = Math.max(startMs, todayStart);
    const endMs = Math.min(nowMs, Date.parse(window.endUtcIso));
    if (endMs <= clippedStart) return null;
    return { startMs: clippedStart, endMs, fullSeconds: Math.floor((endMs - clippedStart) / 1000), open: true };
  }
  const endMs = Date.parse(session.endedAtIso);
  if (!Number.isFinite(endMs) || endMs <= startMs) return null;
  return { startMs, endMs, fullSeconds: Math.floor((endMs - startMs) / 1000), open: false };
}

function overlapSeconds(interval: EffectiveInterval, windowStartMs: number, windowEndMs: number): number {
  const start = Math.max(interval.startMs, windowStartMs);
  const end = Math.min(interval.endMs, windowEndMs);
  return end > start ? Math.floor((end - start) / 1000) : 0;
}

function deltaPercent(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 10000) / 100;
}

/** Weekday -> target work minutes, from persisted personal operations. */
export function workTargetMinutesByWeekday(
  schedule: PersonalOperations,
): Readonly<Record<string, number>> {
  const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
  const out: Record<string, number> = {};
  for (const day of days) out[day] = schedule.targets[day].work;
  return out;
}

const WEEKDAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

export function buildWorkAnalyticsReport(
  data: WorkAnalyticsData,
  window: WorkLocalWindow,
  options: Readonly<{ now?: Date; personalOperations?: PersonalOperations | null }> = {},
): WorkAnalyticsReport {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const windowStartMs = Date.parse(window.startUtcIso);
  const windowEndMs = Date.parse(window.endUtcIso);
  const prevStartMs = Date.parse(window.previousStartUtcIso);
  const prevEndMs = Date.parse(window.previousEndUtcIso);
  const todayStartMs = Date.parse(
    getLocalDayWindow(window.timezone, window.localToday).startUtcIso,
  );

  // Optional canonical weekly pace (work-targets/progress) for weekday targets.
  let targetByWeekday: Readonly<Record<string, number>> | null = null;
  if (options.personalOperations) {
    // Canonical weekly pace from work-targets/progress: weekday targets are
    // taken from its computed days so semantics cannot drift.
    // Weekday targets only: passing no sessions keeps this O(1) in the
    // schedule size instead of re-scanning every session (the builder's
    // own single pass below owns session aggregation).
    const progress = calculateWorkTargetProgress({
      sessions: [],
      personalOperations: options.personalOperations,
      jobSearchReference: null,
      timezone: window.timezone,
      nowIso: now.toISOString(),
      includeOpenSessions: true,
    });
    const byDay: Record<string, number> = {};
    for (const day of progress.days) byDay[day.dayOfWeek] = day.targetWorkMinutes;
    targetByWeekday = byDay;
  }

  const taskById = new Map(data.tasks.map((t) => [t.id, t]));
  const projectById = new Map(data.projects.map((p) => [p.id, p]));
  const goalById = new Map(data.goals.map((g) => [g.id, g]));
  const areaById = new Map(data.areas.map((a) => [a.id, a]));

  const daySeconds = new Map<string, number>();
  const timing = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  type Acc = { seconds: number; previousSeconds: number; sessions: number };
  const projectAcc = new Map<string, Acc>();
  const goalAcc = new Map<string, Acc>();
  const areaAcc = new Map<string, Acc>();
  const trackedByTask = new Map<string, number>();
  const blockSeconds = new Map<string, number>();

  let totalSeconds = 0;
  let previousSeconds = 0;
  let deepSeconds = 0;
  let fragmentedSeconds = 0;
  let sessionCount = 0;
  let previousSessionCount = 0;

  const addAcc = (map: Map<string, Acc>, id: string, seconds: number, previous: number) => {
    const acc = map.get(id) ?? { seconds: 0, previousSeconds: 0, sessions: 0 };
    acc.seconds += seconds;
    acc.previousSeconds += previous;
    if (seconds > 0) acc.sessions += 1;
    map.set(id, acc);
  };

  for (const session of data.sessions) {
    if (window.actor === "owner" && session.actorKind !== "owner") continue;
    const interval = effectiveInterval(session, window, nowMs, todayStartMs);
    if (!interval) continue;
    const currentOverlap = overlapSeconds(interval, windowStartMs, windowEndMs);
    const previousOverlap = overlapSeconds(interval, prevStartMs, prevEndMs);
    if (currentOverlap <= 0 && previousOverlap <= 0) continue;

    if (currentOverlap > 0) {
      sessionCount += 1;
      totalSeconds += currentOverlap;
      const clipStart = Math.max(interval.startMs, windowStartMs);
      const boundedEnd = Math.min(interval.endMs, windowEndMs);
      // Day buckets: single-local-day fast path via cached canonical day
      // window; cross-midnight intervals use splitIntervalByLocalDay.
      const startLocalDate = cachedLocalDate(clipStart, window.timezone);
      const startDayEndMs = Date.parse(cachedDayWindow(window.timezone, startLocalDate).endUtcIso);
      if (boundedEnd <= startDayEndMs) {
        const secs = Math.floor((boundedEnd - clipStart) / 1000);
        if (secs > 0) daySeconds.set(startLocalDate, (daySeconds.get(startLocalDate) ?? 0) + secs);
      } else {
        for (const part of splitIntervalByLocalDay(window.timezone, clipStart, boundedEnd)) {
          daySeconds.set(part.dayKey, (daySeconds.get(part.dayKey) ?? 0) + part.seconds);
        }
      }
      for (const seg of splitSessionByLocalHour(window.timezone, clipStart, boundedEnd)) {
        const row = timing[seg.dayOfWeek];
        if (row) row[seg.hour] = (row[seg.hour] ?? 0) + seg.seconds;
      }
      if (interval.fullSeconds >= DEEP_WORK_MIN_SECONDS) deepSeconds += currentOverlap;
      else fragmentedSeconds += currentOverlap;
      trackedByTask.set(session.taskId, (trackedByTask.get(session.taskId) ?? 0) + currentOverlap);
      if (session.workBlockId) {
        blockSeconds.set(session.workBlockId, (blockSeconds.get(session.workBlockId) ?? 0) + currentOverlap);
      }
    }
    if (previousOverlap > 0) {
      previousSessionCount += 1;
      previousSeconds += previousOverlap;
    }

    const task = taskById.get(session.taskId);
    const projectId = task?.projectId ?? null;
    const goalId = task?.goalId ?? null;
    if (projectId) addAcc(projectAcc, projectId, currentOverlap, previousOverlap);
    if (goalId) addAcc(goalAcc, goalId, currentOverlap, previousOverlap);
    const areaId = resolveAreaId(task?.projectId ?? null, projectById, data.projects);
    if (areaId) addAcc(areaAcc, areaId, currentOverlap, previousOverlap);
  }

  const dailySeries: WorkDailyBucket[] = [];
  let activeDays = 0;
  let targetSecondsElapsed = targetByWeekday ? 0 : null;
  for (let i = 0; i < window.dayCount; i += 1) {
    const date = addDaysToIsoDate(window.startDate, i);
    const seconds = daySeconds.get(date) ?? 0;
    if (seconds > 0) activeDays += 1;
    const dow = weekdayOfLocalDate(date);
    const targetSeconds = targetByWeekday
      ? Math.max(0, Math.round((targetByWeekday[WEEKDAY_NAMES[dow] as string] ?? 0) * 60))
      : null;
    if (targetByWeekday && date <= window.localToday) {
      targetSecondsElapsed = (targetSecondsElapsed ?? 0) + (targetSeconds ?? 0);
    }
    dailySeries.push({ date, dayOfWeek: dow, trackedSeconds: seconds, targetSeconds });
  }

  const weeklyMap = new Map<string, WorkDailyBucket[]>();
  for (const day of dailySeries) {
    const weekStart = addDaysToIsoDate(day.date, -day.dayOfWeek);
    const list = weeklyMap.get(weekStart) ?? [];
    list.push(day);
    weeklyMap.set(weekStart, list);
  }
  const weeklySeries: WorkWeeklyBucket[] = [...weeklyMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([weekStart, days]) => ({
      weekStart,
      trackedSeconds: days.reduce((sum, d) => sum + d.trackedSeconds, 0),
      targetSeconds: targetByWeekday
        ? days.reduce((sum, d) => sum + (d.targetSeconds ?? 0), 0)
        : null,
    }));

  const toAllocationRows = (
    acc: Map<string, Acc>,
    refs: Map<string, WorkReferenceRow>,
    fallbackLabel: string,
  ): WorkAllocationRow[] =>
    [...acc.entries()]
      .map(([id, value]) => ({
        id,
        label: refs.get(id)?.label ?? fallbackLabel,
        trackedSeconds: value.seconds,
        previousTrackedSeconds: value.previousSeconds,
        deltaSeconds: value.seconds - value.previousSeconds,
        deltaPercent: deltaPercent(value.seconds, value.previousSeconds),
        sharePercent: totalSeconds > 0 ? Math.round((value.seconds / totalSeconds) * 10000) / 100 : 0,
        sessionCount: value.sessions,
      }))
      .sort((a, b) => b.trackedSeconds - a.trackedSeconds || a.label.localeCompare(b.label));

  const core = data.workBlocks.filter((b: WorkBlockRow) => b.kind === "core");
  const coreBudget = core.reduce((sum, b) => sum + Math.max(0, b.budgetMinutes), 0);
  const coreActualSeconds = core.reduce((sum, b) => sum + (blockSeconds.get(b.id) ?? 0), 0);
  const coreCompleted = core.filter((b) => b.status === "completed").length;
  const coreSkipped = core.filter((b) => b.status === "skipped").length;

  const estimateTasks = data.tasks.map((t) => ({
    taskId: t.id,
    title: t.title,
    estimateMinutes: t.estimateMinutes,
    trackedSeconds: trackedByTask.get(t.id) ?? 0,
  }));

  const completionCounts = (fromMs: number, toMs: number) => {
    const ids = new Set<string>();
    let nullTaskCount = 0;
    for (const e of data.statusEvents) {
      if (!isTaskCompletedStatus(e.toStatus)) continue;
      const ms = Date.parse(e.occurredAtIso);
      if (ms >= fromMs && ms < toMs) {
        // Deleted-task events (taskId null) each count; named tasks dedupe.
        if (e.taskId) ids.add(e.taskId);
        else nullTaskCount += 1;
      }
    }
    return ids.size + nullTaskCount;
  };

  let completedWithDue = 0;
  let onTime = 0;
  const completedTaskIds = new Set<string>();
  for (const e of data.statusEvents) {
    if (!isTaskCompletedStatus(e.toStatus) || !e.taskId) continue;
    const ms = Date.parse(e.occurredAtIso);
    if (ms < windowStartMs || ms >= windowEndMs) continue;
    if (completedTaskIds.has(e.taskId)) continue;
    completedTaskIds.add(e.taskId);
    const task = taskById.get(e.taskId);
    if (!task?.dueDate) continue;
    completedWithDue += 1;
    const localDate = getLocalDateInTimezone(new Date(ms), window.timezone);
    if (localDate <= task.dueDate) onTime += 1;
  }

  const tasksCreated = (fromMs: number, toMs: number) =>
    data.tasks.filter((t) => {
      const ms = Date.parse(t.createdAtIso);
      return ms >= fromMs && ms < toMs;
    }).length;

  const blockedTaskCount = data.tasks.filter(
    (t) =>
      !isTaskCompletedStatus(t.status) &&
      t.status !== "canceled" &&
      t.archivedAtIso === null &&
      (t.status === "blocked" || (t.blockedReason !== null && t.blockedReason.trim() !== "")),
  ).length;

  const inWindowCheckins = data.checkins.filter(
    (c) => c.localDate >= window.startDate && c.localDate < window.endDateExclusive,
  );
  const reasonCounts = new Map<string, number>();
  let totalOvertime = 0;
  let totalPersonal = 0;
  let personalCount = 0;
  for (const c of inWindowCheckins) {
    totalOvertime += Math.max(0, c.overtimeMinutes ?? 0);
    if (c.overtimeReason && c.overtimeReason.trim() !== "") {
      reasonCounts.set(c.overtimeReason, (reasonCounts.get(c.overtimeReason) ?? 0) + 1);
    }
    if (c.personalMinutes !== null) {
      totalPersonal += Math.max(0, c.personalMinutes);
      personalCount += 1;
    }
  }

  return {
    range: window.range,
    actor: window.actor,
    timezone: window.timezone,
    localToday: window.localToday,
    generatedAtIso: now.toISOString(),
    window: {
      startDate: window.startDate,
      endDateExclusive: window.endDateExclusive,
      startUtcIso: window.startUtcIso,
      endUtcIso: window.endUtcIso,
      dayCount: window.dayCount,
    },
    previousWindow: {
      startDate: window.previousStartDate,
      endDateExclusive: window.previousEndDateExclusive,
      startUtcIso: window.previousStartUtcIso,
      endUtcIso: window.previousEndUtcIso,
    },
    focus: {
      totalTrackedSeconds: totalSeconds,
      previousTotalTrackedSeconds: previousSeconds,
      deltaSeconds: totalSeconds - previousSeconds,
      deltaPercent: deltaPercent(totalSeconds, previousSeconds),
      activeDays,
      dayCount: window.dayCount,
      dailyAverageSeconds: Math.round(totalSeconds / Math.max(1, window.dayCount)),
      dailyAveragePerActiveDaySeconds:
        activeDays > 0 ? Math.round(totalSeconds / activeDays) : 0,
      targetSecondsElapsed:
        targetSecondsElapsed !== null && targetSecondsElapsed > 0 ? targetSecondsElapsed : targetByWeekday ? 0 : null,
      targetPacePercent:
        targetSecondsElapsed !== null && targetSecondsElapsed > 0
          ? Math.round((totalSeconds / targetSecondsElapsed) * 10000) / 100
          : null,
      deepWorkSeconds: deepSeconds,
      fragmentedSeconds,
      deepWorkRatioPercent:
        totalSeconds > 0 ? Math.round((deepSeconds / totalSeconds) * 10000) / 100 : null,
      sessionCount,
      previousSessionCount,
    },
    dailySeries,
    weeklySeries,
    timingMatrixMinutes: timing.map((row) =>
      row.map((seconds) => Math.round((seconds / 60) * 100) / 100),
    ),
    allocation: {
      projects: toAllocationRows(projectAcc, projectById, "Unassigned project"),
      goals: toAllocationRows(goalAcc, goalById, "Unassigned goal"),
      areas: toAllocationRows(areaAcc, areaById, "Unassigned area"),
    },
    planVsReality: {
      coreBlocks: {
        total: core.length,
        completed: coreCompleted,
        skipped: coreSkipped,
        planned: core.filter((b) => b.status === "planned").length,
        active: core.filter((b) => b.status === "active").length,
        adherencePercent: core.length > 0 ? Math.round((coreCompleted / core.length) * 10000) / 100 : null,
        budgetMinutes: coreBudget,
        actualTrackedMinutes: Math.floor(coreActualSeconds / 60),
      },
      estimateAccuracy: aggregateEstimateVsActual(estimateTasks),
    },
    throughput: {
      tasksCompleted: completionCounts(windowStartMs, windowEndMs),
      previousTasksCompleted: completionCounts(prevStartMs, prevEndMs),
      tasksCreated: tasksCreated(windowStartMs, windowEndMs),
      previousTasksCreated: tasksCreated(prevStartMs, prevEndMs),
      completedWithDueDate: completedWithDue,
      onTimeCompletions: onTime,
      onTimeRatePercent:
        completedWithDue > 0 ? Math.round((onTime / completedWithDue) * 10000) / 100 : null,
      blockedTaskCount,
      checkins: {
        count: inWindowCheckins.length,
        totalOvertimeMinutes: totalOvertime,
        overtimeReasonCounts: [...reasonCounts.entries()]
          .map(([reason, count]) => ({ reason, count }))
          .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
        totalPersonalMinutes: totalPersonal,
        averagePersonalMinutes:
          personalCount > 0 ? Math.round((totalPersonal / personalCount) * 100) / 100 : null,
      },
    },
  };
}

function resolveAreaId(
  projectId: string | null,
  projectById: ReadonlyMap<string, WorkReferenceRow>,
  projects: readonly WorkReferenceRow[],
): string | null {
  if (!projectId) return null;
  const fromMap = projectById.get(projectId)?.areaId;
  if (fromMap) return fromMap;
  return projects.find((p) => p.id === projectId)?.areaId ?? null;
}

/**
 * Pure drilldown filtering over normalized rows. The adapter fetches a
 * bounded candidate set and applies this canonical filter so day/heatmap
 * semantics (local tz, open-session policy) live in exactly one place.
 */
export function filterWorkDrilldownRows(
  data: WorkAnalyticsData,
  window: WorkLocalWindow,
  query: WorkDrilldownSliceQuery,
): { rows: WorkDrilldownRow[]; hasMore: boolean } {
  const nowMs = Date.parse(query.window.nowIso);
  const windowStartMs = Date.parse(query.window.startUtcIso);
  const windowEndMs = Date.parse(query.window.endUtcIso);
  const limit = Math.max(1, Math.min(WORK_DRILLDOWN_MAX_LIMIT, Math.floor(query.limit) || 1));
  const taskById = new Map(data.tasks.map((t) => [t.id, t]));
  const projectById = new Map(data.projects.map((p) => [p.id, p]));
  const goalById = new Map(data.goals.map((g) => [g.id, g]));

  const matched: Array<{ row: WorkDrilldownRow; parseStart: number }> = [];
  const drillTodayStartMs = Date.parse(
    getLocalDayWindow(window.timezone, window.localToday).startUtcIso,
  );
  for (const session of data.sessions) {
    if (query.window.actor === "owner" && session.actorKind !== "owner") continue;
    const interval = effectiveInterval(session, window, nowMs, drillTodayStartMs);
    if (!interval) continue;
    const overlap = overlapSeconds(interval, windowStartMs, windowEndMs);
    if (overlap <= 0) continue;
    const task = taskById.get(session.taskId);
    const drilldown = query.drilldown;
    let include = false;
    if (drilldown.kind === "day") {
      const clipStart = Math.max(interval.startMs, windowStartMs);
      const clipEnd = Math.min(interval.endMs, windowEndMs);
      include = splitIntervalByLocalDay(window.timezone, clipStart, clipEnd).some(
        (part) => part.dayKey === drilldown.localDate,
      );
    } else if (drilldown.kind === "week") {
      const clipStart = Math.max(interval.startMs, windowStartMs);
      const clipEnd = Math.min(interval.endMs, windowEndMs);
      const weekEndExclusive = addDaysToIsoDate(drilldown.weekStart, 7);
      include = splitIntervalByLocalDay(window.timezone, clipStart, clipEnd).some(
        (part) => part.dayKey >= drilldown.weekStart && part.dayKey < weekEndExclusive,
      );
    } else if (drilldown.kind === "heatmapCell") {
      const clipStart = Math.max(interval.startMs, windowStartMs);
      const clipEnd = Math.min(interval.endMs, windowEndMs);
      include = splitSessionByLocalHour(window.timezone, clipStart, clipEnd).some(
        (seg) => seg.dayOfWeek === drilldown.dayOfWeek && seg.hour === drilldown.hour,
      );
    } else if (drilldown.kind === "project") {
      include = task?.projectId === drilldown.id;
    } else if (drilldown.kind === "goal") {
      include = task?.goalId === drilldown.id;
    } else {
      const areaId = resolveAreaId(task?.projectId ?? null, projectById, data.projects);
      include = areaId === drilldown.id;
    }
    if (!include) continue;
    matched.push({
      parseStart: interval.startMs,
      row: {
        id: session.id,
        taskId: session.taskId,
        taskTitle: task?.title ?? null,
        projectId: task?.projectId ?? null,
        projectLabel: task?.projectId ? (projectById.get(task.projectId)?.label ?? null) : null,
        goalId: task?.goalId ?? null,
        goalLabel: task?.goalId ? (goalById.get(task.goalId)?.label ?? null) : null,
        startedAtIso: session.startedAtIso,
        endedAtIso: session.endedAtIso,
        durationSeconds: overlap,
        actorKind: session.actorKind,
      },
    });
  }
  matched.sort((a, b) => b.parseStart - a.parseStart);
  return {
    rows: matched.slice(0, limit).map((m) => m.row),
    hasMore: matched.length > limit,
  };
}

/** Async orchestration: resolve tz (canonical), window, fetch, build. */
export async function loadWorkAnalyticsReport(
  repository: WorkAnalyticsRepository,
  timeContext: TimeContextRepository,
  actor: AuthenticatedActor,
  input: WorkReportInput = {},
): Promise<ApplicationResult<WorkAnalyticsReport>> {
  const customValidation = validateCustomDateRange(input.from, input.to);
  if (!customValidation.ok) return applicationFailure(customValidation.message, "validation");
  if (input.range === "custom" && !customValidation.range) {
    return applicationFailure("from and to must be supplied together for a custom date range.", "validation");
  }
  const actorFilter: WorkActorFilter = input.actor ?? "owner";
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) return applicationFailure("Current time is invalid.");
  const tzResult = await resolveEffectiveTimezone(actor, timeContext, input.timezone);
  if (!tzResult.ok) return applicationFailure(tzResult.errorMessage, tzResult.code);
  const range: WorkRange = customValidation.range ? "custom" : (input.range ?? "30d");
  const window = resolveWorkWindow(range, actorFilter, tzResult.data.timezone, now, customValidation.range);
  const dataResult = await repository.listWorkAnalyticsData(
    actor,
    workWindowQuery(window, now.toISOString(), { includeCheckins: input.includeCheckins }),
  );
  if (!dataResult.ok) return applicationFailure("Unable to load work analytics right now.", dataResult.error.code);
  return applicationSuccess(
    buildWorkAnalyticsReport(dataResult.value, window, {
      now,
      personalOperations: input.personalOperations ?? null,
    }),
  );
}

/** On-demand bounded drilldown slice over the same canonical window rules. */
export async function loadWorkDrilldownSlice(
  repository: WorkAnalyticsRepository,
  timeContext: TimeContextRepository,
  actor: AuthenticatedActor,
  input: WorkDrilldownInput,
): Promise<ApplicationResult<WorkDrilldownSlice>> {
  const customValidation = validateCustomDateRange(input.from, input.to);
  if (!customValidation.ok) return applicationFailure(customValidation.message, "validation");
  if (input.range === "custom" && !customValidation.range) {
    return applicationFailure("from and to must be supplied together for a custom date range.", "validation");
  }
  const actorFilter: WorkActorFilter = input.actor ?? "owner";
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) return applicationFailure("Current time is invalid.");
  const tzResult = await resolveEffectiveTimezone(actor, timeContext, input.timezone);
  if (!tzResult.ok) return applicationFailure(tzResult.errorMessage, tzResult.code);
  const range: WorkRange = customValidation.range ? "custom" : (input.range ?? "30d");
  const window = resolveWorkWindow(range, actorFilter, tzResult.data.timezone, now, customValidation.range);
  const limit = Math.max(1, Math.min(WORK_DRILLDOWN_MAX_LIMIT, Math.floor(input.detailLimit ?? 25) || 25));
  const result = await repository.listWorkDrilldownSlice(actor, {
    window: workWindowQuery(window, now.toISOString(), { includeCheckins: input.includeCheckins }),
    drilldown: input.drilldown,
    limit,
  });
  if (!result.ok) return applicationFailure("Unable to load work analytics right now.", result.error.code);
  return applicationSuccess(result.value);
}
