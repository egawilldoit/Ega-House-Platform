import { getTodayScheduleForWeb } from "@/lib/services/today-schedule-service";
import type { Metadata } from "next";

import { getCurrentUser } from "@/lib/services/auth-service";
import { toggleFavoriteAction } from "@/app/(workspace)/favorites/actions";
import { TASK_COMMENT_ACTIONS } from "@/lib/task-comment-actions";
import { TASK_SUBTASK_ACTIONS } from "@/lib/task-subtask-actions";
import { getTasksPageModel, type TasksSearchParams } from "./_lib/tasks-page-model";
import { TasksNewTaskButton } from "@/components/tasks/tasks-new-task-button";
import { TasksPageView } from "./_components/TasksPageView";

export const metadata: Metadata = {
  title: "Tasks",
  description: "Organize, prioritize, and move work forward on one board.",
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
    // The schedule is only useful on the board; skip it for Completed/Archived.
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

  return (
    <>
      <header className="app-page-header flex items-center justify-between gap-4">
        <h1 tabIndex={-1} data-shell-page-title className="app-page-title focus:outline-none">
          Tasks
        </h1>
        <div className="app-page-actions">
          <TasksNewTaskButton testId="tasks-new-task" shortcutOwnerId={user?.id} />
        </div>
      </header>
      <TasksPageView
        model={model}
        dailySchedule={dailySchedule}
        ownerId={user?.id ?? null}
        favouriteAction={toggleFavoriteAction}
        calendarOAuthNotice={calendarOAuthNotice}
        subtaskActions={TASK_SUBTASK_ACTIONS}
        commentActions={TASK_COMMENT_ACTIONS}
      />
    </>
  );
}
