import { getTodayScheduleForWeb } from "@/lib/services/today-schedule-service";
import type { Metadata } from "next";

import { TasksNewTaskButton } from "@/components/tasks/tasks-new-task-button";
import { getCurrentUser } from "@/lib/services/auth-service";
import { toggleFavoriteAction } from "@/app/(workspace)/favorites/actions";
import { buildTaskListUrl } from "@/lib/task-list";
import { getTasksPageModel, type TasksSearchParams } from "./_lib/tasks-page-model";
import { TasksPageView } from "./_components/TasksPageView";
import { TasksModeSwitch } from "./_components/tasks-mode-switch";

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
    <>
      {/* Compact one-row header: no eyebrow and no filler subtitle. Projects
          already lives in the sidebar, so only the primary action remains. */}
      <header className="app-page-header items-center grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-4 max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-3">
        <h1
          tabIndex={-1}
          data-shell-page-title
          className="app-page-title justify-self-start focus:outline-none"
        >
          Tasks
        </h1>
        <TasksModeSwitch
          className="justify-self-center max-md:order-3 max-md:col-span-2 max-md:row-start-2 max-md:mt-1 max-md:justify-self-center"
          backlogActive={backlogActive}
          tasksHref={tasksHref}
          backlogHref={backlogHref}
          tasksCount={model.summary.active}
          backlogCount={model.summary.inbox}
        />
        <div className="app-page-actions justify-self-end max-md:col-start-2 max-md:row-start-1">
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
