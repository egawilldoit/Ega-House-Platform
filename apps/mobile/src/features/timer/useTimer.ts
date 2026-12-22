import { focusManager, useQuery } from "@tanstack/react-query";
import type { TimerWorkspaceState } from "@ega/contracts/mobile";
import { useEffect, useSyncExternalStore } from "react";

import { syncTracking } from "../../background/trackingSync";
import { getApiClient, unwrapApiResult } from "../../lib/api";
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
    refetchOnWindowFocus: true,
  });
}

/**
 * Single reconciliation owner, mounted once at the root. Reconciles when the
 * workspace changes and when the app returns to the foreground, never on a
 * one-second poll. Multiple screens only read `useTimerWorkspace`.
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

  return query;
}
