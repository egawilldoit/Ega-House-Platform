import { useQuery } from "@tanstack/react-query";
import type { TimerWorkspaceState } from "@ega/contracts/mobile";
import { useEffect } from "react";

import { getApiClient, unwrapApiResult } from "../../lib/api";
import { queryClient } from "../../lib/query-client";
import { findCachedProjectName } from "../tasks/projectLookup";
import { timerNotificationService } from "../notifications/timerNotificationService";
import { clearPendingStop, getPendingStop } from "./pendingStop";
import { reconcileTimerWorkspace } from "./reconcile";

export const TIMER_QUERY_KEY = ["timer", "workspace"] as const;
export const TIMER_STALE_TIME = 5_000;

export function useTimerWorkspace() {
  const query = useQuery({
    queryKey: TIMER_QUERY_KEY,
    queryFn: async (): Promise<TimerWorkspaceState> =>
      unwrapApiResult(await getApiClient().timer.workspace()),
    staleTime: TIMER_STALE_TIME,
    refetchOnWindowFocus: true,
  });

  const workspace = query.data;
  useEffect(() => {
    if (!workspace) return;

    void reconcileTimerWorkspace(workspace, {
      getPendingStop,
      stopSession: async (sessionId) => {
        unwrapApiResult(await getApiClient().timer.stop(sessionId));
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["timer"] }),
          queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        ]);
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
  }, [workspace]);

  return query;
}
