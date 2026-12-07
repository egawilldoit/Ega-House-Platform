import { useMutation } from "@tanstack/react-query";
import type {
  CreateTaskInput,
  MobileTaskMutationResponse,
  UpdateTaskInput,
} from "@ega/contracts/mobile";

import { getApiClient, unwrapApiResult } from "../../lib/api";

/** Mutations never retry: a retried write can duplicate server state. */
export const TASK_MUTATION_RETRY = 0;

async function invalidateTasks(): Promise<void> {
  // Lazy so unit tests can import this module without a native runtime.
  const { queryClient } = await import("../../lib/query-client");
  await queryClient.invalidateQueries({ queryKey: ["tasks"] });
}

export function taskMutationOptions<TData, TInput>(
  mutationFn: (input: TInput) => Promise<TData>,
) {
  return {
    mutationFn,
    retry: TASK_MUTATION_RETRY,
    onSettled: () => invalidateTasks(),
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
  return useMutation(
    taskMutationOptions(
      async ({ taskId, remindAt }: { taskId: string; remindAt: string }): Promise<MobileTaskMutationResponse> =>
        unwrapApiResult(await getApiClient().tasks.createReminder(taskId, remindAt, "push")),
    ),
  );
}

export function useCancelTaskReminder() {
  return useMutation(
    taskMutationOptions(
      async ({ taskId, reminderId }: { taskId: string; reminderId: string }): Promise<MobileTaskMutationResponse> =>
        unwrapApiResult(await getApiClient().tasks.cancelReminder(taskId, reminderId)),
    ),
  );
}
