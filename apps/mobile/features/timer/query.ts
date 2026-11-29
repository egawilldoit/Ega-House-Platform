import type { StartTimerInput } from "@ega/contracts";
import type { TimerWorkspaceState } from "@ega/contracts/mobile";
import { getMobileEgaApiClient, unwrapApiResult } from "@/lib/api/ega";
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { taskQueryKeys } from '@/features/tasks/query';
import { todayQueryKeys } from '@/features/today/query';
import { fetchTimerWorkspace, startTimerForTask, stopTimerSession } from '@/lib/api/timer';

export const timerQueryKeys = {
  all: ['timer'] as const,
  workspace: () => ['timer', 'workspace'] as const,
};

function invalidateTimerDependentCaches(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: timerQueryKeys.all }).catch(() => {
    // Best-effort background refresh.
  });
  queryClient.invalidateQueries({ queryKey: todayQueryKeys.all }).catch(() => {
    // Best-effort background refresh.
  });
  queryClient.invalidateQueries({ queryKey: taskQueryKeys.lists() }).catch(() => {
    // Best-effort background refresh.
  });
}

function reconcileTimerWorkspace(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: timerQueryKeys.workspace() }).catch(() => {
    // Adopt the server-authoritative session after a failed mutation.
  });
}

export function useTimerWorkspaceQuery() {
  // No placeholderData — timer is server-authoritative; stale banner shows last synced instead of placeholder.
  // AppState resume and bounded foreground polling reconcile other clients'
  // changes, including reconnects without an AppState transition. AppState's
  // focusManager pauses polling in the background; elapsed ticks stay local.
  return useQuery({
    queryKey: timerQueryKeys.workspace(),
    queryFn: fetchTimerWorkspace,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    refetchInterval: 30_000,
  });
}

export function useStartTimerMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (taskId: string) => startTimerForTask(taskId),
    onSuccess: () => {
      invalidateTimerDependentCaches(queryClient);
    },
    onError: () => {
      reconcileTimerWorkspace(queryClient);
    },
  });
}

export function useStopTimerMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (sessionId: string) => stopTimerSession(sessionId),
    onSuccess: () => {
      invalidateTimerDependentCaches(queryClient);
    },
    onError: () => {
      reconcileTimerWorkspace(queryClient);
    },
  });
}

export function useWorkBlockTimerMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: StartTimerInput & { sessionId?: string }) => {
      const timer = getMobileEgaApiClient().timer;
      return unwrapApiResult(await (input.sessionId
        ? timer.switch({ ...input, sessionId: input.sessionId })
        : timer.start(input.taskId, input.workBlockId)));
    },
    onSuccess: (response) => {
      queryClient.setQueryData<TimerWorkspaceState>(timerQueryKeys.workspace(), (current) =>
        current && { ...current, activeSession: response.activeSession });
      invalidateTimerDependentCaches(queryClient);
    },
    onError: () => reconcileTimerWorkspace(queryClient),
  });
}
