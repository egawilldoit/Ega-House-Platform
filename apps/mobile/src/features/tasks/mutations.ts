import { useMutation } from "@tanstack/react-query";
import type {
  CreateTaskInput,
  MobileTaskMutationResponse,
  UpdateTaskInput,
} from "@ega/contracts/mobile";

import { syncTracking } from "../../background/trackingSync";
import { getApiClient, unwrapApiResult } from "../../lib/api";

/** Mutations never retry: a retried write can duplicate server state. */
export const TASK_MUTATION_RETRY = 0;

export type InvalidationKeys = readonly (readonly unknown[])[];

const TASK_INVALIDATION_KEYS: InvalidationKeys = [["tasks"]];

async function invalidateKeys(keys: InvalidationKeys): Promise<void> {
  // Lazy so unit tests can import this module without a native runtime.
  const { queryClient } = await import("../../lib/query-client");
  await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

export function taskMutationOptions<TData, TInput>(
  mutationFn: (input: TInput) => Promise<TData>,
  invalidationKeys: InvalidationKeys = TASK_INVALIDATION_KEYS,
) {
  return {
    mutationFn,
    retry: TASK_MUTATION_RETRY,
    onSettled: () => invalidateKeys(invalidationKeys),
  };
}

export function useCreateTask() {
  return useMutation(
    taskMutationOptions(async (input: CreateTaskInput): Promise<MobileTaskMutationResponse> =>
      unwrapApiResult(await getApiClient().tasks.create(input)),
    ),
  );
}

export function useUpdateTask() {
  return useMutation(
    taskMutationOptions(
      async ({ taskId, input }: { taskId: string; input: UpdateTaskInput }): Promise<MobileTaskMutationResponse> =>
        unwrapApiResult(await getApiClient().tasks.update(taskId, input)),
    ),
  );
}

export function useArchiveTask() {
  return useMutation(
    taskMutationOptions(async (taskId: string): Promise<MobileTaskMutationResponse> =>
      unwrapApiResult(await getApiClient().tasks.archive(taskId)),
    ),
  );
}

export function useUnarchiveTask() {
  return useMutation(
    taskMutationOptions(async (taskId: string): Promise<MobileTaskMutationResponse> =>
      unwrapApiResult(await getApiClient().tasks.unarchive(taskId)),
    ),
  );
}

export function useCreateTaskReminder() {
  return useMutation({
    ...taskMutationOptions(
      async ({ taskId, remindAt }: { taskId: string; remindAt: string }): Promise<MobileTaskMutationResponse> =>
        unwrapApiResult(await getApiClient().tasks.createReminder(taskId, remindAt, "push")),
    ),
    onSettled: async () => {
      await invalidateKeys(TASK_INVALIDATION_KEYS);
      void syncTracking();
    },
  });
}

export function useCancelTaskReminder() {
  return useMutation({
    ...taskMutationOptions(
      async ({ taskId, reminderId }: { taskId: string; reminderId: string }): Promise<MobileTaskMutationResponse> =>
        unwrapApiResult(await getApiClient().tasks.cancelReminder(taskId, reminderId)),
    ),
    onSettled: async () => {
      await invalidateKeys(TASK_INVALIDATION_KEYS);
      void syncTracking();
    },
  });
}

/** Put a backlog task on Today's plan; both task and today caches change. */
export function usePlanTaskForToday() {
  return useMutation(
    taskMutationOptions(
      async ({ taskId, date }: { taskId: string; date: string }) =>
        unwrapApiResult(await getApiClient().today.plan(taskId, date)),
      [["tasks"], ["today"]],
    ),
  );
}
