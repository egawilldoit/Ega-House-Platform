import { useQuery } from "@tanstack/react-query";
import type { TaskListQuery } from "@ega/api-client";
import { DEFAULT_TASK_VIEW_DEFINITION } from "@ega/contracts/common/task-list";
import type {
  MobileTaskListResponse,
  MobileTaskMutationResponse,
} from "@ega/contracts/mobile";

import { getApiClient, unwrapApiResult } from "../../lib/api";

export type TaskFilter = "active" | "completed" | "all";

export const TASKS_STALE_TIME = 30_000;

export function tasksQueryKey(filter: TaskFilter) {
  return ["tasks", filter] as const;
}

/** Map a UI filter onto the canonical transport query. */
export function buildTaskListQuery(filter: TaskFilter): TaskListQuery {
  switch (filter) {
    case "active":
      return {
        view: { ...DEFAULT_TASK_VIEW_DEFINITION, activeOnly: true },
        limit: 100,
      };
    case "completed":
      return { status: "done", includeArchived: true, limit: 100 };
    case "all":
      return { includeArchived: true, limit: 100 };
  }
}

export function useTasks(filter: TaskFilter) {
  return useQuery({
    queryKey: tasksQueryKey(filter),
    queryFn: async (): Promise<MobileTaskListResponse> =>
      unwrapApiResult(await getApiClient().tasks.list(buildTaskListQuery(filter))),
    staleTime: TASKS_STALE_TIME,
  });
}

export function useTask(taskId: string | null) {
  return useQuery({
    queryKey: ["tasks", "detail", taskId] as const,
    enabled: Boolean(taskId),
    queryFn: async (): Promise<MobileTaskMutationResponse> =>
      unwrapApiResult(await getApiClient().tasks.get(taskId as string)),
    staleTime: TASKS_STALE_TIME,
  });
}
