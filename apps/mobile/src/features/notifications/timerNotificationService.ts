import type { TimerNotificationPayload } from "../../../modules/ega-timer-notification";
import type { PendingStop } from "../timer/pendingStop";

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
  stopSession: (sessionId: string) => Promise<void>;
  dismiss: () => void;
  update: (payload: TimerNotificationPayload) => void;
  setPending: (pending: PendingStop) => Promise<void>;
  clearPending: () => Promise<void>;
  invalidate: (queryKey: readonly string[]) => Promise<void>;
  currentState: () => TimerNotificationState | null;
  now: () => number;
};

/**
 * Shared Stop path for the notification action and the in-app button.
 * Success dismisses; failure persists `pendingStop` and updates the body,
 * never dismissing optimistically.
 */
export async function handleTimerStop(
  sessionId: string,
  dependencies: TimerStopDependencies,
): Promise<boolean> {
  try {
    await dependencies.stopSession(sessionId);
    dependencies.dismiss();
    await dependencies.clearPending();
    await dependencies.invalidate(["timer"]);
    await dependencies.invalidate(["tasks"]);
    return true;
  } catch {
    await dependencies.setPending({ sessionId, stoppedAtMs: dependencies.now() });
    const state = dependencies.currentState() ?? {
      sessionId,
      title: "Focus timer",
      startedAtMs: dependencies.now(),
    };
    dependencies.update(
      buildTimerNotificationPayload({ ...state, sessionId }, "Stop failed — tap to retry"),
    );
    return false;
  }
}

/** Native Stop action / deep-link entry point. */
export async function handleNotificationStopAction(sessionId: string): Promise<boolean> {
  const [{ getApiClient, unwrapApiResult }, { queryClient }, pendingStop, native] =
    await Promise.all([
      import("../../lib/api"),
      import("../../lib/query-client"),
      import("../timer/pendingStop"),
      import("../../../modules/ega-timer-notification"),
    ]);

  return handleTimerStop(sessionId, {
    stopSession: async (id) => {
      await unwrapApiResult(await getApiClient().timer.stop(id));
    },
    dismiss: () => native.dismissTimerNotification(),
    update: (payload) => native.updateTimerNotification(payload),
    setPending: pendingStop.setPendingStop,
    clearPending: pendingStop.clearPendingStop,
    invalidate: async (queryKey) => {
      await queryClient.invalidateQueries({ queryKey: [...queryKey] });
    },
    currentState: () => lastState,
    now: () => Date.now(),
  });
}
