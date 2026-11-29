import { getTodayScheduleForWeb } from "@/lib/services/today-schedule-service";
import type { Metadata } from "next";

import { TasksNewTaskButton } from "@/components/tasks/tasks-new-task-button";
import { getCurrentUser } from "@/lib/services/auth-service";
import { toggleFavoriteAction } from "@/app/(workspace)/favorites/actions";
import { getTasksPageModel, type TasksSearchParams } from "./_lib/tasks-page-model";
import { TasksPageView } from "./_components/TasksPageView";

export const metadata: Metadata = {
  title: "Tasks",
  description: "Organize, prioritize, and move work forward from one clear execution queue.",
};

type TasksPageProps = {
  searchParams: Promise<TasksSearchParams & { success?: string; error?: string }>;
};

export default async function TasksPage({ searchParams }: TasksPageProps) {
  const resolvedSearchParams = await searchParams;
  const [user, model, dailySchedule] = await Promise.all([
    getCurrentUser(),
    getTasksPageModel(resolvedSearchParams),
    getTodayScheduleForWeb().catch(() => null),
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
      {/* Compact one-row header: no eyebrow and no filler subtitle. Projects
          already lives in the sidebar, so only the primary action remains. */}
      <header className="app-page-header items-center">
        <h1
          tabIndex={-1}
          data-shell-page-title
          className="app-page-title focus:outline-none"
        >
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
      />
    </>
  );
}
