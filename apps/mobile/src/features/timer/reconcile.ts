import type { TimerWorkspaceState } from "@ega/contracts/mobile";

import type { PendingStop } from "./pendingStop";

export type TimerNotificationState = {
  sessionId: string;
  title: string;
  startedAtMs: number;
};

export type ReconcileOutcome = "shown" | "dismissed" | "pending-failed";

export type TimerReconciliationDependencies = {
  getPendingStop: () => Promise<PendingStop | null>;
  stopSession: (sessionId: string) => Promise<void>;
  clearPendingStop: () => Promise<void>;
  showNotification: (state: TimerNotificationState) => void;
  dismissNotification: () => void;
};

function toNotificationState(workspace: TimerWorkspaceState): TimerNotificationState | null {
  const active = workspace.activeSession;
  if (!active) return null;
  return {
    sessionId: active.sessionId,
    title: active.taskTitle,
    startedAtMs: Date.parse(active.startedAt),
  };
}

/**
 * Foreground reconciliation, never a 1-second poll:
 * 1. retry a persisted pending stop;
 * 2. show/refresh the chronometer notification for an active session;
 * 3. dismiss it when no session remains.
 */
export async function reconcileTimerWorkspace(
  workspace: TimerWorkspaceState,
  dependencies: TimerReconciliationDependencies,
): Promise<ReconcileOutcome> {
  const pendingStop = await dependencies.getPendingStop();
  if (pendingStop) {
    try {
      await dependencies.stopSession(pendingStop.sessionId);
      await dependencies.clearPendingStop();
      if (workspace.activeSession?.sessionId === pendingStop.sessionId) {
        // The cached workspace is stale: the session we just stopped is still
        // in it, so do not re-post its notification.
        dependencies.dismissNotification();
        return "dismissed";
      }
    } catch {
      // Keep the notification and the pending marker so a later foreground
      // retry or the Stop action can finish the stop.
      const state = toNotificationState(workspace);
      if (state) dependencies.showNotification(state);
      return "pending-failed";
    }
  }

  const state = toNotificationState(workspace);
  if (state) {
    dependencies.showNotification(state);
    return "shown";
  }

  dependencies.dismissNotification();
  return "dismissed";
}
