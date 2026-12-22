import type { TimerWorkspaceState } from "@ega/contracts/mobile";

import type { PendingStop } from "./pendingStop";
import { isSessionGoneError } from "./stopTime";

export type TimerNotificationState = {
  sessionId: string;
  title: string;
  startedAtMs: number;
  projectName?: string;
  /** Keep the retry message visible while a pending stop keeps failing. */
  stopFailed?: boolean;
};

export type ReconcileOutcome = "shown" | "dismissed" | "pending-failed";

export type TimerReconciliationDependencies = {
  getPendingStop: () => Promise<PendingStop | null>;
  stopSession: (sessionId: string, stoppedAtMs?: number) => Promise<void>;
  clearPendingStop: () => Promise<void>;
  showNotification: (state: TimerNotificationState) => void;
  dismissNotification: () => void;
  /** Optional: enrich the notification with the project cached for this task. */
  resolveProjectName?: (taskId: string) => string | undefined;
};

function toNotificationState(
  workspace: TimerWorkspaceState,
  resolveProjectName?: (taskId: string) => string | undefined,
): TimerNotificationState | null {
  const active = workspace.activeSession;
  if (!active) return null;
  const projectName = resolveProjectName?.(active.taskId);
  return {
    sessionId: active.sessionId,
    title: active.taskTitle,
    startedAtMs: Date.parse(active.startedAt),
    ...(projectName ? { projectName } : {}),
  };
}

/**
 * Foreground reconciliation, never a 1-second poll:
 * 1. retry a persisted pending stop at its original press time;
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
      await dependencies.stopSession(pendingStop.sessionId, pendingStop.stoppedAtMs);
      await dependencies.clearPendingStop();
      if (workspace.activeSession?.sessionId === pendingStop.sessionId) {
        // The cached workspace is stale: the session we just stopped is still
        // in it, so do not re-post its notification.
        dependencies.dismissNotification();
        return "dismissed";
      }
    } catch (error) {
      if (isSessionGoneError(error)) {
        // The session is no longer open on the server: stop retrying forever.
        await dependencies.clearPendingStop();
        if (workspace.activeSession?.sessionId === pendingStop.sessionId) {
          dependencies.dismissNotification();
          return "dismissed";
        }
      } else {
        // Keep the notification and the pending marker so a later foreground
        // retry or the Stop action can finish the stop. Never overwrite a
        // "Stop failed" message with a normal chronometer body.
        const state = toNotificationState(workspace, dependencies.resolveProjectName);
        if (state) {
          const belongsToActive = workspace.activeSession?.sessionId === pendingStop.sessionId;
          dependencies.showNotification(belongsToActive ? { ...state, stopFailed: true } : state);
        }
        return "pending-failed";
      }
    }
  }

  const state = toNotificationState(workspace, dependencies.resolveProjectName);
  if (state) {
    dependencies.showNotification(state);
    return "shown";
  }

  dependencies.dismissNotification();
  return "dismissed";
}
