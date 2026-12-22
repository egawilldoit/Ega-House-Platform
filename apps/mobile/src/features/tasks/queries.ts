import { useQuery } from "@tanstack/react-query";
import type { TaskListQuery } from "@ega/api-client";
import { DEFAULT_TASK_VIEW_DEFINITION } from "@ega/contracts/common/task-list";
import type {
  MobileTaskListResponse,
  MobileTaskMutationResponse,
} from "@ega/contracts/mobile";

import { getApiClient, unwrapApiResult } from "../../lib/api";
import { TASKS_REFRESH_MS } from "../../lib/live-refresh";

export type TaskFilter = "active" | "backlog" | "completed" | "all";

export const TASKS_STALE_TIME = 30_000;
export const DEFAULT_TASK_LIMIT = 50;

export function tasksQueryKey(filter: TaskFilter, limit = DEFAULT_TASK_LIMIT) {
  return ["tasks", filter, limit] as const;
}

/** Map a UI filter onto the canonical transport query. */
export function buildTaskListQuery(
  filter: TaskFilter,
  limit = DEFAULT_TASK_LIMIT,
): TaskListQuery {
  switch (filter) {
    case "active":
    case "backlog":
      // Backlog is derived from the active set (no due date, no Today plan)
      // so the server keeps one authoritative active-only query.
      return {
        view: { ...DEFAULT_TASK_VIEW_DEFINITION, activeOnly: true },
        limit,
      };
    case "completed":
      return { status: "done", includeArchived: true, limit };
    case "all":
      return { includeArchived: true, limit };
  }
}

export function useTasks(filter: TaskFilter, limit = DEFAULT_TASK_LIMIT) {
  return useQuery({
    queryKey: tasksQueryKey(filter, limit),
    queryFn: async (): Promise<MobileTaskListResponse> =>
      unwrapApiResult(await getApiClient().tasks.list(buildTaskListQuery(filter, limit))),
    staleTime: TASKS_STALE_TIME,
    refetchInterval: TASKS_REFRESH_MS,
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
