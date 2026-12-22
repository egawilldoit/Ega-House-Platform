import { focusManager, useQuery } from "@tanstack/react-query";
import type { TimerWorkspaceState } from "@ega/contracts/mobile";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { syncTracking } from "../../background/trackingSync";
import { getApiClient, unwrapApiResult } from "../../lib/api";
import { TIMER_REFRESH_MS } from "../../lib/live-refresh";
import { queryClient } from "../../lib/query-client";
import { timerNotificationService } from "../notifications/timerNotificationService";
import { findCachedProjectName } from "../tasks/projectLookup";
import { clearPendingStop, getPendingStop } from "./pendingStop";
import { reconcileTimerWorkspace } from "./reconcile";
import { resolveStopEndedAt, stopSessionWithEndedAt } from "./stopTime";

export const TIMER_QUERY_KEY = ["timer", "workspace"] as const;
export const TIMER_STALE_TIME = 5_000;

function subscribeToFocus(onChange: () => void): () => void {
  return focusManager.subscribe(onChange);
}

/** Workspace query only: safe to call from any screen without side effects. */
export function useTimerWorkspace() {
  return useQuery({
    queryKey: TIMER_QUERY_KEY,
    queryFn: async (): Promise<TimerWorkspaceState> =>
      unwrapApiResult(await getApiClient().timer.workspace()),
    staleTime: TIMER_STALE_TIME,
    refetchInterval: TIMER_REFRESH_MS,
  });
}

/**
 * Single reconciliation owner, mounted once at the root. Reconciles when the
 * workspace changes and when the app returns to the foreground. Multiple
 * screens only read `useTimerWorkspace`.
 */
export function useTimerReconciliation() {
  const query = useTimerWorkspace();
  const workspace = query.data;
  const focused = useSyncExternalStore(
    subscribeToFocus,
    () => focusManager.isFocused(),
    () => true,
  );

  useEffect(() => {
    if (!workspace || !focused) return;

    void reconcileTimerWorkspace(workspace, {
      getPendingStop,
      stopSession: async (sessionId, stoppedAtMs) => {
        const active =
          workspace.activeSession?.sessionId === sessionId ? workspace.activeSession : null;
        const startedAtMs = active ? Date.parse(active.startedAt) : undefined;
        const endedAt = resolveStopEndedAt(stoppedAtMs, startedAtMs);
        await stopSessionWithEndedAt(sessionId, endedAt, async (id, at) => {
          unwrapApiResult(await getApiClient().timer.stop(id, at));
        });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["timer"] }),
          queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        ]);
        await syncTracking();
      },
      clearPendingStop,
      showNotification: (state) => {
        void timerNotificationService.show(state);
      },
      dismissNotification: () => {
        void timerNotificationService.dismiss();
      },
      resolveProjectName: (taskId) => findCachedProjectName(queryClient, taskId),
    });
  }, [workspace, focused]);

  // A timer started or stopped elsewhere also changes today's sessions, the
  // tasks, and which nudges are still true ("No timer running").
  const sessionId = workspace ? (workspace.activeSession?.sessionId ?? null) : undefined;
  const previousSessionId = useRef(sessionId);
  useEffect(() => {
    const previous = previousSessionId.current;
    previousSessionId.current = sessionId;
    if (previous === undefined || sessionId === undefined || previous === sessionId) return;
    void queryClient.invalidateQueries({ queryKey: ["timer", "sessions"] });
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void syncTracking();
  }, [sessionId]);

  return query;
}
