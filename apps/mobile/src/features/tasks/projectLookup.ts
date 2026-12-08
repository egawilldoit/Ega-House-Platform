import type { MobileTaskListResponse } from "@ega/contracts/mobile";
import type { QueryClient } from "@tanstack/react-query";

/**
 * Project name for a task from the already-cached task lists. Read-only: it
 * never triggers a request just to decorate a notification.
 */
export function findCachedProjectName(
  queryClient: QueryClient,
  taskId: string,
): string | undefined {
  for (const [, data] of queryClient.getQueriesData<MobileTaskListResponse>({
    queryKey: ["tasks"],
  })) {
    const task = data?.tasks?.find((candidate) => candidate.id === taskId);
    if (task?.project?.name) return task.project.name;
  }
  return undefined;
}
