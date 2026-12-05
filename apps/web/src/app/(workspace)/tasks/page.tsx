import { getTodayScheduleForWeb } from "@/lib/services/today-schedule-service";
import type { Metadata } from "next";

import { getCurrentUser } from "@/lib/services/auth-service";
import { toggleFavoriteAction } from "@/app/(workspace)/favorites/actions";
import { TASK_COMMENT_ACTIONS } from "@/lib/task-comment-actions";
import { TASK_SUBTASK_ACTIONS } from "@/lib/task-subtask-actions";
import { buildTaskListUrl } from "@/lib/task-list";
import { getTasksPageModel, type TasksSearchParams } from "./_lib/tasks-page-model";
import { TasksWorkbench } from "./_components/TasksWorkbench";

export const metadata: Metadata = {
  title: "Tasks",
  description: "Organize, prioritize, and move work forward from one clear execution queue.",
};

type TasksPageProps = {
  searchParams: Promise<TasksSearchParams & { success?: string; error?: string }>;
};

export default async function TasksPage({ searchParams }: TasksPageProps) {
  const resolvedSearchParams = await searchParams;
  const tasksPromise = getTasksPageModel(resolvedSearchParams);
  const [user, model, dailySchedule] = await Promise.all([
    getCurrentUser(),
    tasksPromise,
    // The schedule is only useful on Active; skip it for Backlog/Completed/Archived.
    tasksPromise.then((model) =>
      model.parsed.activeTab === "active"
        ? getTodayScheduleForWeb().catch(() => null)
        : null,
    ),
  ]);
  const calendarOAuthNotice = resolvedSearchParams.error
    ? { tone: "error" as const, message: resolvedSearchParams.error.slice(0, 180) }
    : resolvedSearchParams.success
      ? {
          tone: "success" as const,
          message: resolvedSearchParams.success.slice(0, 180),
        }
      : null;

  const taskUrlFilters = model.taskUrlFilters;
  const modeFilters = taskUrlFilters.filters.filter((filter) => filter.field !== "status");
  const backlogActive = model.parsed.activeTab === "inbox";
  const tasksModeTab = backlogActive ? "active" : model.parsed.activeTab;
  const tasksHref = buildTaskListUrl("/tasks", {
    ...taskUrlFilters,
    tab: tasksModeTab,
    filters: modeFilters,
  });
  const backlogHref = buildTaskListUrl("/tasks", {
    ...taskUrlFilters,
    tab: "inbox",
    filters: modeFilters,
  });

  return (
    <TasksWorkbench
      model={model}
      dailySchedule={dailySchedule}
      ownerId={user?.id ?? null}
      shortcutOwnerId={user?.id}
      favouriteAction={toggleFavoriteAction}
      calendarOAuthNotice={calendarOAuthNotice}
      tasksHref={tasksHref}
      backlogHref={backlogHref}
      tasksModeTab={tasksModeTab}
      backlogActive={backlogActive}
      subtaskActions={TASK_SUBTASK_ACTIONS}
      commentActions={TASK_COMMENT_ACTIONS}
    />
  );
}
