import { useMutation } from "@tanstack/react-query";
import type { TimerStartResponse, TimerWorkspaceState } from "@ega/contracts/mobile";

import { syncTracking } from "../../background/trackingSync";
import { getApiClient, unwrapApiResult } from "../../lib/api";
import { queryClient } from "../../lib/query-client";
import { findCachedProjectName } from "../tasks/projectLookup";
import {
  handleNotificationStopAction,
  timerNotificationService,
} from "../notifications/timerNotificationService";
import { resolveTimerTaskAction } from "./actions";
import { TIMER_QUERY_KEY } from "./useTimer";

async function invalidateTimerAndTasks(): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["timer"] }),
    queryClient.invalidateQueries({ queryKey: ["tasks"] }),
  ]);
}

function notifyStarted(activeSession: TimerStartResponse["activeSession"]): void {
  void timerNotificationService.show({
    sessionId: activeSession.sessionId,
    title: activeSession.taskTitle,
    startedAtMs: Date.parse(activeSession.startedAt),
    projectName: findCachedProjectName(queryClient, activeSession.taskId),
  });
}

export function useTimerActions() {
  const start = useMutation({
    mutationFn: async (taskId: string): Promise<TimerStartResponse> =>
      unwrapApiResult(await getApiClient().timer.start(taskId)),
    retry: 0,
    onSuccess: async (result) => {
      notifyStarted(result.activeSession);
      await invalidateTimerAndTasks();
      void syncTracking();
    },
  });

  const switchTask = useMutation({
    mutationFn: async (taskId: string): Promise<TimerStartResponse> => {
      const workspace = queryClient.getQueryData<TimerWorkspaceState>(TIMER_QUERY_KEY);
      const action = resolveTimerTaskAction(taskId, workspace?.activeSession?.sessionId);
      if (action.kind === "start") {
        return unwrapApiResult(await getApiClient().timer.start(action.taskId));
      }
      return unwrapApiResult(await getApiClient().timer.switch(action.input));
    },
    retry: 0,
    onSuccess: async (result) => {
      notifyStarted(result.activeSession);
      await invalidateTimerAndTasks();
      void syncTracking();
    },
  });

  const stop = useMutation({
    mutationFn: async (sessionId: string): Promise<void> => {
      const stopped = await handleNotificationStopAction(sessionId);
      if (!stopped) throw new Error("Stop failed — tap to retry");
    },
    retry: 0,
    onSettled: async () => {
      await invalidateTimerAndTasks();
      void syncTracking();
    },
  });

  return { start, switchTask, stop };
}
