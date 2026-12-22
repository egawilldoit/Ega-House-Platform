import type { TimerWorkspaceState } from "@ega/contracts/mobile";

import type { TimerNotificationPayload } from "../../../modules/ega-timer-notification";
import type { PendingStop } from "../timer/pendingStop";
import {
  preserveEarlierPendingStop,
  resolveStopEndedAt,
  stopSessionWithEndedAt,
} from "../timer/stopTime";

/**
 * The single notification engine for timer alerts. Feature code calls this
 * facade; it never imports the native module or expo-notifications directly.
 */
export type TimerNotificationState = {
  sessionId: string;
  title: string;
  startedAtMs: number;
  projectName?: string;
  /** Keep the retry message visible while a pending stop keeps failing. */
  stopFailed?: boolean;
};

let lastState: TimerNotificationState | null = null;
let dismissedSessionId: string | null = null;

export type NotificationPermissionState =
  | "granted"
  | "denied"
  | "undetermined"
  | "unavailable";

/**
 * Read the OS notification permission through the notification owner, keeping
 * expo-notifications out of feature code and out of the startup module graph.
 */
export async function getNotificationPermissionState(): Promise<NotificationPermissionState> {
  try {
    const Notifications = await import("expo-notifications");
    const permissions = await Notifications.getPermissionsAsync();
    if (permissions.granted) return "granted";
    if (permissions.status === Notifications.PermissionStatus.DENIED) return "denied";
    return "undetermined";
  } catch {
    return "unavailable";
  }
}

/**
 * A swipe-away is not a Stop: the server session keeps running, but the
 * foreground reconcile must not re-post the notification for that session.
 */
export function markNotificationDismissed(sessionId: string): void {
  dismissedSessionId = sessionId;
}

export function getDismissedSessionId(): string | null {
  return dismissedSessionId;
}

/** A new session or an explicit dismiss clears the swipe-away suppression. */
function syncDismissedSession(sessionId: string): void {
  if (dismissedSessionId !== null && dismissedSessionId !== sessionId) {
    dismissedSessionId = null;
  }
}

export function buildTimerNotificationPayload(
  state: TimerNotificationState,
  body = state.stopFailed
    ? "Stop failed — tap to retry"
    : state.projectName
      ? `${state.projectName} · Focus session`
      : "Focus session",
): TimerNotificationPayload {
  return {
    sessionId: state.sessionId,
    title: state.title,
    body,
    startedAtMs: state.startedAtMs,
  };
}

export type TimerNotificationBridge = {
  show(payload: TimerNotificationPayload): void;
  update(payload: TimerNotificationPayload): void;
  dismiss(): void;
};

async function loadBridge(): Promise<TimerNotificationBridge | null> {
  try {
    const native = await import("../../../modules/ega-timer-notification");
    return {
      show: native.showTimerNotification,
      update: native.updateTimerNotification,
      dismiss: native.dismissTimerNotification,
    };
  } catch {
    // iOS, web, and unit tests have no Android native module: safe no-op.
    return null;
  }
}

export const timerNotificationService = {
  async show(state: TimerNotificationState): Promise<void> {
    lastState = state;
    syncDismissedSession(state.sessionId);
    if (dismissedSessionId === state.sessionId) return;
    (await loadBridge())?.show(buildTimerNotificationPayload(state));
  },
  async update(state: TimerNotificationState): Promise<void> {
    lastState = state;
    syncDismissedSession(state.sessionId);
    (await loadBridge())?.update(buildTimerNotificationPayload(state));
  },
  async dismiss(): Promise<void> {
    dismissedSessionId = null;
    (await loadBridge())?.dismiss();
  },
};

export type TimerStopDependencies = {
  stopSession: (sessionId: string, endedAt?: string) => Promise<void>;
  dismiss: () => void;
  update: (payload: TimerNotificationPayload) => void;
  setPending: (pending: PendingStop) => Promise<void>;
  clearPending: () => Promise<void>;
  /** Optional: preserve an earlier pending press time across failed retries. */
  getPending?: () => Promise<PendingStop | null>;
  invalidate: (queryKey: readonly string[]) => Promise<void>;
  currentState: () => TimerNotificationState | null;
  now: () => number;
};

/**
 * Shared Stop path for the notification action and the in-app button.
 * Every stop carries the original press time as endedAt (unless clock skew
 * puts it at/before the session start). A 404 means the session is already
 * gone and clears pending; a 400 validation on endedAt retries without it.
 * Success dismisses; any other failure persists `pendingStop` and updates the
 * body, never dismissing optimistically and never overwriting an earlier
 * press time for the same session.
 */
export async function handleTimerStop(
  sessionId: string,
  dependencies: TimerStopDependencies,
  stoppedAtMs?: number,
): Promise<boolean> {
  const current = dependencies.currentState();
  let existingPending: PendingStop | null = null;
  if (dependencies.getPending) {
    try {
      existingPending = await dependencies.getPending();
    } catch {
      existingPending = null;
    }
  }
  const pressMs =
    existingPending?.sessionId === sessionId
      ? Math.min(existingPending.stoppedAtMs, stoppedAtMs ?? dependencies.now())
      : stoppedAtMs ?? dependencies.now();
  const startedAtMs = current?.sessionId === sessionId ? current.startedAtMs : undefined;
  const endedAt = resolveStopEndedAt(pressMs, startedAtMs);

  try {
    await stopSessionWithEndedAt(sessionId, endedAt, dependencies.stopSession);
  } catch {
    await dependencies.setPending(preserveEarlierPendingStop(existingPending, sessionId, pressMs));
    const state = current ?? {
      sessionId,
      title: "Focus timer",
      startedAtMs: pressMs,
    };
    dependencies.update(
      buildTimerNotificationPayload({ ...state, sessionId }, "Stop failed — tap to retry"),
    );
    return false;
  }

  dependencies.dismiss();
  await dependencies.clearPending();
  await dependencies.invalidate(["timer"]);
  await dependencies.invalidate(["tasks"]);
  return true;
}

/** Native Stop action / deep-link entry point. */
export async function handleNotificationStopAction(
  sessionId: string,
  stoppedAtMs?: number,
): Promise<boolean> {
  // Capture the press time before the dynamic imports so a slow start never
  // moves the stopped-at instant later than the tap itself.
  const pressedAtMs = stoppedAtMs ?? Date.now();
  const [{ getApiClient, unwrapApiResult }, { queryClient }, pendingStop, native, tracking] =
    await Promise.all([
      import("../../lib/api"),
      import("../../lib/query-client"),
      import("../timer/pendingStop"),
      import("../../../modules/ega-timer-notification"),
      import("../../background/trackingSync"),
    ]);

  const workspace = queryClient.getQueryData<TimerWorkspaceState>(["timer", "workspace"]);
  const active =
    workspace?.activeSession?.sessionId === sessionId ? workspace.activeSession : null;
  const workspaceState: TimerNotificationState | null = active
    ? {
        sessionId: active.sessionId,
        title: active.taskTitle,
        startedAtMs: Date.parse(active.startedAt),
      }
    : null;

  const stopped = await handleTimerStop(
    sessionId,
    {
      stopSession: async (id, endedAt) => {
        await unwrapApiResult(await getApiClient().timer.stop(id, endedAt));
      },
      dismiss: () => native.dismissTimerNotification(),
      update: (payload) => native.updateTimerNotification(payload),
      setPending: pendingStop.setPendingStop,
      clearPending: pendingStop.clearPendingStop,
      getPending: pendingStop.getPendingStop,
      invalidate: async (queryKey) => {
        await queryClient.invalidateQueries({ queryKey: [...queryKey] });
      },
      currentState: () => {
        if (lastState?.sessionId === sessionId) return lastState;
        return workspaceState;
      },
      now: () => Date.now(),
    },
    pressedAtMs,
  );
  if (stopped) await tracking.syncTracking();
  return stopped;
}
