"use client";

import type { ComponentProps } from "react";
import { useCallback, useEffect, useOptimistic, useTransition } from "react";
import type { DailySchedule } from "@ega/application";
import { useRouter } from "next/navigation";

import { TasksNewTaskButton } from "@/components/tasks/tasks-new-task-button";
import type { TasksPageModel, TasksWorkbenchTab } from "../_lib/tasks-page-model";
import { TasksModeSwitch, type TasksModeKey } from "./tasks-mode-switch";
import { TasksPageView } from "./TasksPageView";

type TasksWorkbenchProps = {
  model: TasksPageModel;
  dailySchedule?: DailySchedule | null;
  ownerId?: string | null;
  shortcutOwnerId?: string;
  favouriteAction?: (formData: FormData) => void | Promise<void>;
  calendarOAuthNotice?: { tone: "success" | "error"; message: string } | null;
  tasksHref: string;
  backlogHref: string;
  tasksModeTab: TasksWorkbenchTab;
  backlogActive: boolean;
  subtaskActions: ComponentProps<typeof TasksPageView>["subtaskActions"];
  commentActions: ComponentProps<typeof TasksPageView>["commentActions"];
};

/**
 * Lightweight client shell: URL remains authoritative, while local optimistic
 * mode state lets Tasks ↔ Backlog render on the first frame.
 */
export function TasksWorkbench({
  model,
  dailySchedule,
  ownerId = null,
  shortcutOwnerId,
  favouriteAction,
  calendarOAuthNotice,
  tasksHref,
  backlogHref,
  tasksModeTab,
  backlogActive,
  subtaskActions,
  commentActions,
}: TasksWorkbenchProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const baseMode: TasksModeKey = backlogActive ? "backlog" : "tasks";
  const [mode, setOptimisticMode] = useOptimistic<TasksModeKey>(baseMode);

  useEffect(() => {
    function syncModeFromLocation() {
      const tab = new URLSearchParams(window.location.search).get("tab")?.toLowerCase();
      const nextMode: TasksModeKey = tab === "inbox" || tab === "backlog" ? "backlog" : "tasks";
      // App Router already fetches the popped route's RSC payload; an extra
      // router.refresh() here only refetched the same surface twice.
      startTransition(() => setOptimisticMode(nextMode));
    }

    window.addEventListener("popstate", syncModeFromLocation);
    return () => window.removeEventListener("popstate", syncModeFromLocation);
  }, [router, setOptimisticMode, startTransition]);

  const handleModeChange = useCallback(
    (nextMode: TasksModeKey, href: string) => {
      startTransition(() => {
        setOptimisticMode(nextMode);
        router.push(href, { scroll: false });
      });
    },
    [router, setOptimisticMode, startTransition],
  );

  const effectiveBacklogActive = mode === "backlog";
  const activeTabOverride: TasksWorkbenchTab = effectiveBacklogActive ? "inbox" : tasksModeTab;

  return (
    <>
      {/* Compact one-row header: no eyebrow and no filler subtitle. */}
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
          backlogActive={effectiveBacklogActive}
          tasksHref={tasksHref}
          backlogHref={backlogHref}
          tasksCount={model.summary.active}
          backlogCount={model.summary.inbox}
          onModeChange={handleModeChange}
        />
        <div className="app-page-actions justify-self-end max-md:col-start-2 max-md:row-start-1">
          <TasksNewTaskButton testId="tasks-new-task" shortcutOwnerId={shortcutOwnerId} />
        </div>
      </header>
      <TasksPageView
        model={model}
        dailySchedule={dailySchedule}
        ownerId={ownerId}
        favouriteAction={favouriteAction}
        calendarOAuthNotice={calendarOAuthNotice}
        activeTabOverride={activeTabOverride}
        subtaskActions={subtaskActions}
        commentActions={commentActions}
      />
    </>
  );
}
