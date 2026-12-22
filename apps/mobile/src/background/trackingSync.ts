import type {
  MobileTaskListResponse,
  TimerSessionItem,
  TimerSessionListResponse,
  TimerWorkspaceState,
} from "@ega/contracts/mobile";
import {
  getTrackingDay,
  planTrackingNudges,
  type TimeWindow,
  type TrackingNudge,
} from "@ega/domain/tracking";

import {
  TASK_REMINDER_PREFIX,
  TRACKING_NUDGE_PREFIX,
  buildTrackingNotifications,
  cancelAllTrackingNotifications,
  pendingTaskReminders,
  reconcileTrackingNotifications,
  type DesiredNotification,
} from "../features/notifications/trackingNotifications";
import type { TrackingSettings } from "../features/tracking/settings";
import { reconcileTimerWorkspace } from "../features/timer/reconcile";

export type TrackingSyncDependencies = {
  getAccessToken: () => Promise<string | null>;
  now: () => Date;
  getTimezone: () => string;
  getSettings: () => Promise<TrackingSettings>;
  getWorkspace: () => Promise<TimerWorkspaceState>;
  getSessions: (fromIso: string, toIso: string) => Promise<TimerSessionListResponse>;
  getActiveTasks: () => Promise<MobileTaskListResponse>;
  setWorkspaceCache: (workspace: TimerWorkspaceState) => Promise<void> | void;
  reconcileTimer: (workspace: TimerWorkspaceState) => Promise<void>;
  /** The widget and Quick Settings tile have no React tree to refresh them here. */
  updateWidget: (workspace: TimerWorkspaceState, tasks: MobileTaskListResponse) => Promise<void>;
  applyNotifications: (
    desired: readonly DesiredNotification[],
    options: Readonly<{ managedPrefixes: readonly string[] }>,
  ) => Promise<void>;
  cancelAllNotifications: () => Promise<void>;
};

/** Latest `endedAt` that falls inside the local day window. */
export function latestEndedAtToday(
  sessions: readonly TimerSessionItem[],
  day: TimeWindow,
): string | null {
  const startMs = Date.parse(day.startIso);
  const endMs = Date.parse(day.endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;

  let bestMs = Number.NEGATIVE_INFINITY;
  let best: string | null = null;
  for (const session of sessions) {
    if (session.endedAt === null) continue;
    const ms = Date.parse(session.endedAt);
    if (!Number.isFinite(ms) || ms < startMs || ms >= endMs) continue;
    if (ms > bestMs) {
      bestMs = ms;
      best = session.endedAt;
    }
  }
  return best;
}

export function createTrackingSyncRunner(dependencies: TrackingSyncDependencies) {
  return async function runSyncOnce(): Promise<void> {
    try {
      let token: string | null = null;
      try {
        token = await dependencies.getAccessToken();
      } catch {
        token = null;
      }
      if (!token) {
        try {
          await dependencies.cancelAllNotifications();
        } catch {
          // Local cleanup is best effort.
        }
        return;
      }

      const now = dependencies.now();
      const timezone = dependencies.getTimezone();
      const day = getTrackingDay(now, timezone);

      const [settingsResult, workspaceResult, sessionsResult, tasksResult] =
        await Promise.allSettled([
          dependencies.getSettings(),
          dependencies.getWorkspace(),
          dependencies.getSessions(day.startIso, day.endIso),
          dependencies.getActiveTasks(),
        ]);

      const settings = settingsResult.status === "fulfilled" ? settingsResult.value : null;
      const workspace = workspaceResult.status === "fulfilled" ? workspaceResult.value : null;
      const sessions = sessionsResult.status === "fulfilled" ? sessionsResult.value : null;
      const tasks = tasksResult.status === "fulfilled" ? tasksResult.value : null;

      if (workspace !== null) {
        try {
          await dependencies.setWorkspaceCache(workspace);
        } catch {
          // Cache writes are best effort.
        }
        try {
          await dependencies.reconcileTimer(workspace);
        } catch {
          // Notification reconciliation for the chronometer is best effort.
        }
        if (tasks !== null) {
          try {
            await dependencies.updateWidget(workspace, tasks);
          } catch {
            // The next sync repaints the widget.
          }
        }
      }

      // A failed timer request means nudges cannot be safely recomputed, so
      // leave the already scheduled nudges untouched. Disabled tracking needs
      // no timer data to know there should be no nudges.
      const trackingManaged =
        settings !== null &&
        (!settings.enabled || (workspace !== null && sessions !== null));
      const tasksManaged = tasks !== null;

      if (!trackingManaged && !tasksManaged) return;

      let nudges: TrackingNudge[] = [];
      if (trackingManaged && settings !== null && settings.enabled) {
        const lastStoppedAt = latestEndedAtToday(sessions?.sessions ?? [], day);
        nudges = planTrackingNudges({
          now,
          timezone,
          schedule: settings.schedule,
          activeStartedAt: workspace?.activeSession?.startedAt ?? null,
          lastStoppedAt,
          mutedDate: settings.mutedDate,
        });
      }

      const taskReminders =
        tasks !== null ? pendingTaskReminders(tasks.tasks, now.getTime()) : [];
      const desired = buildTrackingNotifications({
        nowMs: now.getTime(),
        nudges: trackingManaged ? nudges : [],
        taskReminders,
      });

      const managedPrefixes: string[] = [];
      if (trackingManaged) managedPrefixes.push(TRACKING_NUDGE_PREFIX);
      if (tasksManaged) managedPrefixes.push(TASK_REMINDER_PREFIX);

      await dependencies.applyNotifications(desired, { managedPrefixes });
    } catch {
      // Background sync must never crash the app or task worker.
    }
  };
}

/**
 * Single-flight with one queued rerun: a call during a running sync triggers
 * exactly one more run after the current one finishes.
 */
export function createSingleFlightSync(
  runOnce: () => Promise<void>,
): () => Promise<void> {
  let active: Promise<void> | null = null;
  let queued: Promise<void> | null = null;
  let rerunRequested = false;

  return () => {
    if (!active) {
      const loop = (async () => {
        try {
          do {
            rerunRequested = false;
            try {
              await runOnce();
            } catch {
              // runOnce is expected not to throw; keep the loop alive anyway.
            }
          } while (rerunRequested);
        } finally {
          active = null;
          queued = null;
        }
      })();
      active = loop;
      return loop;
    }

    rerunRequested = true;
    if (!queued) {
      const current = active;
      queued = current.then(
        () => {},
        () => {},
      );
    }
    return queued;
  };
}

async function defaultGetWorkspace(): Promise<TimerWorkspaceState> {
  const { getApiClient, unwrapApiResult } = await import("../lib/api");
  return unwrapApiResult(await getApiClient().timer.workspace());
}

async function defaultGetSessions(
  fromIso: string,
  toIso: string,
): Promise<TimerSessionListResponse> {
  const { getApiClient, unwrapApiResult } = await import("../lib/api");
  return unwrapApiResult(await getApiClient().timer.sessions(fromIso, toIso));
}

async function defaultGetActiveTasks(): Promise<MobileTaskListResponse> {
  const [{ getApiClient, unwrapApiResult }, { buildTaskListQuery }] = await Promise.all([
    import("../lib/api"),
    import("../features/tasks/queries"),
  ]);
  // 200 is the server's TASK_LIST_MAX_LIMIT for the active task list.
  return unwrapApiResult(await getApiClient().tasks.list(buildTaskListQuery("active", 200)));
}

async function defaultReconcileTimer(workspace: TimerWorkspaceState): Promise<void> {
  const [
    { getApiClient, unwrapApiResult },
    { queryClient },
    pendingStop,
    { timerNotificationService },
    { findCachedProjectName },
    { resolveStopEndedAt, stopSessionWithEndedAt },
  ] = await Promise.all([
    import("../lib/api"),
    import("../lib/query-client"),
    import("../features/timer/pendingStop"),
    import("../features/notifications/timerNotificationService"),
    import("../features/tasks/projectLookup"),
    import("../features/timer/stopTime"),
  ]);

  // Awaited below: a headless run may be torn down as soon as the sync resolves.
  let notificationUpdate: Promise<void> = Promise.resolve();
  await reconcileTimerWorkspace(workspace, {
    getPendingStop: pendingStop.getPendingStop,
    stopSession: async (sessionId, stoppedAtMs) => {
      const active =
        workspace.activeSession?.sessionId === sessionId ? workspace.activeSession : null;
      const endedAt = resolveStopEndedAt(
        stoppedAtMs,
        active ? Date.parse(active.startedAt) : undefined,
      );
      await stopSessionWithEndedAt(sessionId, endedAt, async (id, at) => {
        unwrapApiResult(await getApiClient().timer.stop(id, at));
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["timer"] }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      ]);
      // This run's timer data is now stale: queue one rerun. Never await it
      // here, because it only starts after this run finishes.
      void syncTracking();
    },
    clearPendingStop: pendingStop.clearPendingStop,
    showNotification: (state) => {
      notificationUpdate = timerNotificationService.show(state);
    },
    dismissNotification: () => {
      notificationUpdate = timerNotificationService.dismiss();
    },
    resolveProjectName: (taskId) => findCachedProjectName(queryClient, taskId),
  });
  await notificationUpdate;
}

async function defaultUpdateWidget(
  workspace: TimerWorkspaceState,
  tasks: MobileTaskListResponse,
): Promise<void> {
  const [
    { getAccessToken },
    { hydrateOutbox, listOutboxEntries },
    { getLocalTodayIso },
    { buildWidgetSnapshot, serializeWidgetSnapshot },
    { setWidgetSnapshot },
  ] = await Promise.all([
    import("../lib/session"),
    import("../lib/outbox"),
    import("../features/tasks/grouping"),
    import("../features/widgets/snapshot"),
    import("../../modules/ega-widgets"),
  ]);
  await hydrateOutbox();
  // Signing out during the sync already cleared the widget; keep it cleared.
  if (!(await getAccessToken())) return;
  setWidgetSnapshot(
    serializeWidgetSnapshot(
      buildWidgetSnapshot({
        tasks: tasks.tasks,
        activeSession: workspace.activeSession,
        queuedCount: listOutboxEntries().length,
        todayIso: getLocalTodayIso(),
        counts: {
          overdueCount: tasks.counters.overdue,
          todayCount: tasks.counters.dueToday,
        },
      }),
    ),
  );
}

const defaultDependencies: TrackingSyncDependencies = {
  async getAccessToken() {
    const { getAccessToken } = await import("../lib/session");
    return getAccessToken();
  },
  now: () => new Date(),
  getTimezone: () => {
    // Keep timezone lookup synchronous; settings module only needs Intl here.
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  },
  async getSettings() {
    const { getTrackingSettings } = await import("../features/tracking/settings");
    return getTrackingSettings();
  },
  getWorkspace: defaultGetWorkspace,
  getSessions: defaultGetSessions,
  getActiveTasks: defaultGetActiveTasks,
  async setWorkspaceCache(workspace) {
    const [{ queryClient }, { TIMER_QUERY_KEY }] = await Promise.all([
      import("../lib/query-client"),
      import("../features/timer/useTimer"),
    ]);
    queryClient.setQueryData(TIMER_QUERY_KEY, workspace);
  },
  reconcileTimer: defaultReconcileTimer,
  updateWidget: defaultUpdateWidget,
  async applyNotifications(desired, options) {
    const { getAccessToken } = await import("../lib/session");
    let token: string | null = null;
    try {
      token = await getAccessToken();
    } catch {
      token = null;
    }
    if (!token) {
      await cancelAllTrackingNotifications();
      return;
    }
    await reconcileTrackingNotifications(desired, {
      managedPrefixes: options.managedPrefixes,
    });
  },
  async cancelAllNotifications() {
    await cancelAllTrackingNotifications();
  },
};

const runSyncOnce = createTrackingSyncRunner(defaultDependencies);

/** Reload the timer and tasks, then replan every local notification. */
export const syncTracking = createSingleFlightSync(runSyncOnce);
