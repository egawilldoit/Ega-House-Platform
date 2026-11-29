import { createClient } from "@/lib/supabase/server";
import {
  getCurrentLocalDayWindow,
  splitIntervalByLocalDay,
} from "@ega/domain/time-context";
import {
  getSessionDurationWithinWindowSeconds,
  getTaskSessionDurationSeconds,
  sessionOverlapsWindow,
  type SessionWindow,
  type TaskSessionDurationRow,
} from "@/lib/session-duration";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

export {
  getSessionDurationWithinWindowSeconds,
  getTaskSessionDurationSeconds,
  sessionOverlapsWindow,
} from "@/lib/session-duration";
export type { SessionWindow, TaskSessionDurationRow } from "@/lib/session-duration";

export function getCurrentDayWindow(now = new Date(), timezone?: string): SessionWindow {
  if (timezone) {
    const dayWindow = getCurrentLocalDayWindow(timezone, now);
    return {
      startIso: dayWindow.startUtcIso,
      endIso: now.toISOString(),
    };
  }
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);

  return {
    startIso: dayStart.toISOString(),
    endIso: now.toISOString(),
  };
}

export async function getTaskTotalDurationMap(
  supabase: SupabaseServerClient,
  taskIds: string[],
  nowIso = new Date().toISOString(),
) {
  const result = await getTaskTrackedTimeSummary(supabase, taskIds, nowIso);
  if (!result.data) {
    throw new Error(result.errorMessage ?? "Failed to load task session totals.");
  }
  return result.data.trackedSecondsByTask;
}

/**
 * Distinct owner-local days with tracked time, per Task.
 *
 * Day membership comes from the canonical `splitIntervalByLocalDay` primitive,
 * so a session that crosses local midnight counts every day it actually
 * touched, and a session already split into one row per day yields the same
 * set. Ids are chunked and rows paged: the result is a count, never a sample.
 * RLS remains the owner authority, matching the other Timer read helpers.
 */
export async function getTaskActiveDayCountMap(
  supabase: SupabaseServerClient,
  taskIds: string[],
  timezone: string,
  nowIso = new Date().toISOString(),
): Promise<Record<string, number>> {
  const uniqueTaskIds = Array.from(new Set(taskIds.filter(Boolean)));
  if (uniqueTaskIds.length === 0) return {};

  const nowMs = Date.parse(nowIso);
  const daysByTask = new Map<string, Set<string>>();

  for (const chunk of chunkTaskIds(uniqueTaskIds)) {
    let from = 0;

    for (;;) {
      const { data, error } = await supabase
        .from("task_sessions")
        .select("task_id, started_at, ended_at")
        .in("task_id", chunk)
        .order("started_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + SESSION_PAGE_SIZE - 1);

      if (error) {
        throw new Error("Failed to load task active days.");
      }

      const page = data ?? [];
      for (const session of page) {
        const startedAtMs = Date.parse(session.started_at);
        if (!Number.isFinite(startedAtMs)) continue;
        const endedAtMs = session.ended_at ? Date.parse(session.ended_at) : nowMs;
        if (!Number.isFinite(endedAtMs)) continue;

        const days = daysByTask.get(session.task_id) ?? new Set<string>();
        for (const part of splitIntervalByLocalDay(
          timezone,
          startedAtMs,
          Math.max(endedAtMs, startedAtMs),
        )) {
          days.add(part.dayKey);
        }
        daysByTask.set(session.task_id, days);
      }

      if (page.length < SESSION_PAGE_SIZE) break;
      from += SESSION_PAGE_SIZE;
    }
  }

  const result: Record<string, number> = {};
  for (const [taskId, days] of daysByTask) {
    result[taskId] = days.size;
  }
  return result;
}

/**
 * Positive `tasks.estimate_minutes` per Task id, for effort-vs-estimate display.
 * Only Tasks that carry an estimate appear in the map.
 */
export async function getTaskEstimateMinutesMap(
  supabase: SupabaseServerClient,
  taskIds: string[],
): Promise<Record<string, number>> {
  const uniqueTaskIds = Array.from(new Set(taskIds.filter(Boolean)));
  if (uniqueTaskIds.length === 0) return {};

  const estimates: Record<string, number> = {};

  for (const chunk of chunkTaskIds(uniqueTaskIds)) {
    const { data, error } = await supabase
      .from("tasks")
      .select("id, estimate_minutes")
      .in("id", chunk);

    if (error) {
      throw new Error("Failed to load task estimates.");
    }

    for (const task of data ?? []) {
      if (typeof task.estimate_minutes === "number" && task.estimate_minutes > 0) {
        estimates[task.id] = task.estimate_minutes;
      }
    }
  }

  return estimates;
}

const TASK_ID_QUERY_CHUNK = 200;
const SESSION_PAGE_SIZE = 1000;

function chunkTaskIds(taskIds: string[]) {
  const chunks: string[][] = [];
  for (let index = 0; index < taskIds.length; index += TASK_ID_QUERY_CHUNK) {
    chunks.push(taskIds.slice(index, index + TASK_ID_QUERY_CHUNK));
  }
  return chunks;
}

/**
 * Lifetime tracked seconds per Task plus the Tasks with a running session.
 *
 * Ids are chunked so PostgREST URLs stay bounded, and every chunk is paged so
 * the implicit row cap never silently under-reports. Session duration comes
 * from the canonical Timer helper, so these totals are the same numbers the
 * Timer surface shows.
 */
export async function getTaskTrackedTimeSummary(
  supabase: SupabaseServerClient,
  taskIds: string[],
  nowIso = new Date().toISOString(),
): Promise<{
  data: {
    trackedSecondsByTask: Record<string, number>;
    /** Tasks with a running session; their total is still moving. */
    openSessionTaskIds: string[];
  } | null;
  errorMessage: string | null;
}> {
  const uniqueTaskIds = Array.from(new Set(taskIds.filter(Boolean)));

  if (uniqueTaskIds.length === 0) {
    return {
      data: { trackedSecondsByTask: {}, openSessionTaskIds: [] },
      errorMessage: null,
    };
  }

  const totals: Record<string, number> = {};
  const openSessionTaskIds = new Set<string>();

  for (const chunk of chunkTaskIds(uniqueTaskIds)) {
    let from = 0;

    for (;;) {
      const { data, error } = await supabase
        .from("task_sessions")
        .select("task_id, started_at, ended_at, duration_seconds")
        .in("task_id", chunk)
        .order("started_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + SESSION_PAGE_SIZE - 1);

      if (error) {
        return { data: null, errorMessage: "Failed to load task session totals." };
      }

      const page = (data ?? []) as TaskSessionDurationRow[];
      for (const session of page) {
        totals[session.task_id] =
          (totals[session.task_id] ?? 0) + getTaskSessionDurationSeconds(session, nowIso);
        if (session.ended_at === null) {
          openSessionTaskIds.add(session.task_id);
        }
      }

      if (page.length < SESSION_PAGE_SIZE) break;
      from += SESSION_PAGE_SIZE;
    }
  }

  return {
    data: {
      trackedSecondsByTask: totals,
      openSessionTaskIds: Array.from(openSessionTaskIds),
    },
    errorMessage: null,
  };
}

export type TaskSessionSummary = {
  totalSeconds: number;
  weekSeconds: number;
  weekSessionCount: number;
};

/**
 * Session rows for a Task scope, summarized for both lifetime tracked time and
 * a supplied week window. Ids are chunked so PostgREST URLs stay bounded, and
 * each chunk is paged so the implicit row cap never silently under-reports.
 * Callers pass every Task id whose historical time should be retained
 * (including archived Tasks).
 */
export async function getTaskSessionSummaryMap(
  supabase: SupabaseServerClient,
  taskIds: string[],
  weekWindow: SessionWindow,
  nowIso = new Date().toISOString(),
): Promise<{
  sessions: TaskSessionDurationRow[];
  byTask: Record<string, TaskSessionSummary>;
}> {
  const uniqueTaskIds = Array.from(new Set(taskIds.filter(Boolean)));

  if (uniqueTaskIds.length === 0) {
    return { sessions: [], byTask: {} };
  }

  const sessions: TaskSessionDurationRow[] = [];

  for (const chunk of chunkTaskIds(uniqueTaskIds)) {
    let from = 0;

    for (;;) {
      const { data, error } = await supabase
        .from("task_sessions")
        .select("task_id, started_at, ended_at, duration_seconds")
        .in("task_id", chunk)
        .order("started_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + SESSION_PAGE_SIZE - 1);

      if (error) {
        throw new Error(`Failed to load task session totals: ${error.message}`);
      }

      const page = (data ?? []) as TaskSessionDurationRow[];
      sessions.push(...page);

      if (page.length < SESSION_PAGE_SIZE) break;
      from += SESSION_PAGE_SIZE;
    }
  }

  const summaries: Record<string, TaskSessionSummary> = {};

  for (const session of sessions) {
    const summary = summaries[session.task_id] ?? {
      totalSeconds: 0,
      weekSeconds: 0,
      weekSessionCount: 0,
    };

    summary.totalSeconds += getTaskSessionDurationSeconds(session, nowIso);
    summary.weekSeconds += getSessionDurationWithinWindowSeconds(session, weekWindow, nowIso);
    if (sessionOverlapsWindow(session, weekWindow, nowIso)) {
      summary.weekSessionCount += 1;
    }

    summaries[session.task_id] = summary;
  }

  return { sessions, byTask: summaries };
}

// Keep the web import surface stable while using the application-owned formatter.
export { formatDurationLabel } from "@ega/application/shared/duration";
