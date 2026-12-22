import {
  getCurrentWeekWindow,
  getLocalDateInTimezone,
  getLocalDayWindow,
} from "@ega/domain/time-context";

import { getCurrentUser } from "@/lib/services/auth-service";
import {
  getLatestTaskHandoffNote,
  getTimerHistorySessions,
  getTimerWorkspaceData,
} from "@/lib/services/timer-service";
import { getWebTimeContext } from "@/lib/services/time-context-service";
import { getTimerContinueCandidate } from "./continue-task";
import {
  buildTimerTaskRollups,
  filterTimerSessionHistory,
  parseTimerHistoryView,
} from "./session-history";

export type TimerSearchParams = {
  actionError?: string;
  actionSuccess?: string;
  stoppedTaskId?: string;
  stoppedSessionId?: string;
  /** Recent-session project filter (exact project name). */
  project?: string;
  /** Session history view: today | week | by_task. */
  history?: string;
  /** Legacy #442 range preset; mapped onto a view when `history` is absent. */
  range?: string;
};

export async function getTimerPageModel(searchParams: TimerSearchParams) {
  const actionError = searchParams.actionError?.slice(0, 180) ?? null;
  const actionSuccess = searchParams.actionSuccess?.slice(0, 180) ?? null;
  const stoppedTaskId = searchParams.stoppedTaskId?.slice(0, 80) ?? null;
  const stoppedSessionId = searchParams.stoppedSessionId?.slice(0, 200) ?? null;
  const project = searchParams.project?.trim().slice(0, 120) || null;
  const historyView = parseTimerHistoryView(searchParams.history, searchParams.range);
  // Timer tracked-today uses the owner's persisted EGA House timezone so web
  // Timer and the Hono Timer transport agree on the local day.
  const timeContext = await getWebTimeContext().catch(() => null);
  const timezone = timeContext?.timezone ?? "UTC";
  const localToday =
    timeContext?.localDate ?? getLocalDateInTimezone(new Date(), timezone);
  const now = new Date();
  const weekWindow = getCurrentWeekWindow(timezone, now);
  // Today and This Week read exactly the sessions their view shows. By Task
  // omits the window because its rollups are lifetime, not window-scoped.
  const historyWindow =
    historyView === "today"
      ? (() => {
          const dayWindow = getLocalDayWindow(timezone, localToday);
          return { startIso: dayWindow.startUtcIso, endIso: dayWindow.endUtcIso };
        })()
      : historyView === "week"
        ? { startIso: weekWindow.weekStartUtcIso, endIso: now.toISOString() }
        : undefined;
  const [workspaceData, user, historyResult] = await Promise.all([
    getTimerWorkspaceData(timeContext ? { timezone: timeContext.timezone } : undefined),
    getCurrentUser(),
    getTimerHistorySessions(historyWindow ? { window: historyWindow } : undefined),
  ]);
  if (historyResult.errorMessage || !historyResult.data) {
    throw new Error(
      `Failed to load timer history: ${historyResult.errorMessage ?? "unknown error"}`,
    );
  }
  const {
    tasks,
    openSessions,
    todaySessions,
    todayTaskBreakdown,
    todayTotalDurationSeconds,
    weekTotalSeconds,
    sevenDayAvgSeconds,
    sessionHistory,
    taskTotalDurations,
    taskActiveDayCounts,
    taskEstimates,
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
    ...new Set([
      ...boundedSessionHistory.map((session) => session.projectName),
      ...historyResult.data.map((session) => session.projectName),
    ]),
  ].sort((left, right) => left.localeCompare(right));
  const filteredSessionHistory = filterTimerSessionHistory(historyResult.data, {
    project,
    timezone,
    fromDate: historyView === "today" ? localToday : historyView === "week" ? weekWindow.weekStart : null,
    toDate: historyView === "today" ? localToday : historyView === "week" ? weekWindow.weekEnd : null,
  });
  const taskRollups =
    historyView === "by_task"
      ? buildTimerTaskRollups(filteredSessionHistory, timezone)
      : [];
  // The one-click Continue action always points at the newest still-startable
  // task, independent of the Recent-sessions filters.
  const continueCandidate = getTimerContinueCandidate({
    sessionHistory: boundedSessionHistory,
    tasks,
    todayTaskBreakdown,
    taskTotalDurations,
  });
  // Only the active card needs the last note, so idle Timer pays no extra read.
  const activeHandoffNote = activeSession
    ? (await getLatestTaskHandoffNote(activeSession.task_id).catch(() => null))?.data ?? null
    : null;
  return {
    actionError,
    actionSuccess,
    stoppedTaskId,
    stoppedSessionId,
    ownerUserId: user?.id ?? null,
    timezone: timeContext?.timezone ?? null,
    /** Server clock captured for the page model (untracked-gap fallback). */
    nowIso: now.toISOString(),
    /** Canonical owner-local date, used as the manual-session default. */
    todayDate: localToday,
    tasks,
    openSessions,
    /** All sessions overlapping today, including the running one. */
    todaySessions,
    todayTaskBreakdown,
    todayTotalDurationSeconds,
    weekTotalSeconds,
    sevenDayAvgSeconds,
    historyView,
    weekStartDate: weekWindow.weekStart,
    weekEndDate: weekWindow.weekEnd,
    sessionHistory: filteredSessionHistory,
    /** Loaded rows for the current view before the project filter. */
    sessionViewTotal: historyResult.data.length,
    /** Any completed session at all, so an empty view is never "no history". */
    sessionHistoryTotal: boundedSessionHistory.length,
    sessionFilters: { project },
    sessionProjectOptions,
    taskRollups,
    taskTotalDurations,
    taskActiveDayCounts,
    taskEstimates,
    activeSession,
    activeHandoffNote,
    continueCandidate,
  };
}

export type TimerPageModel = Awaited<ReturnType<typeof getTimerPageModel>>;
