import { getLocalDateInTimezone } from "@ega/domain/time-context";

import { getCurrentUser } from "@/lib/services/auth-service";
import { getTimerWorkspaceData } from "@/lib/services/timer-service";
import { getWebTimeContext } from "@/lib/services/time-context-service";
import {
  filterTimerSessionHistory,
  parseTimerSessionRange,
} from "./session-history";

export type TimerSearchParams = {
  actionError?: string;
  actionSuccess?: string;
  stoppedTaskId?: string;
  /** Recent-session project filter (exact project name). */
  project?: string;
  /** Recent-session date-range preset. */
  range?: string;
};

export async function getTimerPageModel(searchParams: TimerSearchParams) {
  const actionError = searchParams.actionError?.slice(0, 180) ?? null;
  const actionSuccess = searchParams.actionSuccess?.slice(0, 180) ?? null;
  const stoppedTaskId = searchParams.stoppedTaskId?.slice(0, 80) ?? null;
  const project = searchParams.project?.trim().slice(0, 120) || null;
  const range = parseTimerSessionRange(searchParams.range);
  // Timer tracked-today uses the owner's persisted EGA House timezone so web
  // Timer and the Hono Timer transport agree on the local day.
  const timeContext = await getWebTimeContext().catch(() => null);
  const timezone = timeContext?.timezone ?? "UTC";
  const localToday =
    timeContext?.localDate ?? getLocalDateInTimezone(new Date(), timezone);
  const [workspaceData, user] = await Promise.all([
    getTimerWorkspaceData(timeContext ? { timezone: timeContext.timezone } : undefined),
    getCurrentUser(),
  ]);
  const {
    tasks,
    openSessions,
    todayTaskBreakdown,
    todayTotalDurationSeconds,
    weekTotalSeconds,
    sevenDayAvgSeconds,
    sessionHistory,
    taskTotalDurations,
  } = workspaceData;
  const activeSession = openSessions[0] ?? null;
  const seenSessionIds = new Set<string>();
  const deduplicatedSessionHistory = (sessionHistory ?? []).filter((session) => {
    if (!session?.id) {
      return false;
    }
    if (seenSessionIds.has(session.id)) {
      return false;
    }
    seenSessionIds.add(session.id);
    return true;
  });
  const boundedSessionHistory = deduplicatedSessionHistory.slice(0, 50);
  const sessionProjectOptions = [
    ...new Set(boundedSessionHistory.map((session) => session.projectName)),
  ].sort((left, right) => left.localeCompare(right));
  const filteredSessionHistory = filterTimerSessionHistory(boundedSessionHistory, {
    project,
    range,
    timezone,
    today: localToday,
  });
  return {
    actionError,
    actionSuccess,
    stoppedTaskId,
    ownerUserId: user?.id ?? null,
    timezone: timeContext?.timezone ?? null,
    /** Canonical owner-local date, used as the manual-session default. */
    todayDate: localToday,
    tasks,
    openSessions,
    todayTaskBreakdown,
    todayTotalDurationSeconds,
    weekTotalSeconds,
    sevenDayAvgSeconds,
    sessionHistory: filteredSessionHistory,
    sessionHistoryTotal: boundedSessionHistory.length,
    sessionFilters: { project, range },
    sessionProjectOptions,
    taskTotalDurations,
    activeSession,
  };
}

export type TimerPageModel = Awaited<ReturnType<typeof getTimerPageModel>>;
