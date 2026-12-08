"use client";

import type { ComponentProps } from "react";
import { useOptimistic, useTransition } from "react";
import type { DailySchedule } from "@ega/application";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ListChecks } from "lucide-react";

import {
  cancelTaskReminderAction,
  createTaskReminderAction,
  addTaskDependencyAction,
  removeTaskDependencyAction,
  unarchiveTaskAction,
  updateTaskInlineAction,
  updateTaskFieldDraftAction,
  bulkTaskFieldAction,
  bulkTaskArchiveAction,
  bulkTaskCancelAndArchiveAction,
  cancelAndArchiveTaskAction,
  undoTaskCompletionAction,
  quickRescheduleTaskAction,
  planTaskForTodayAction,
} from "@/app/(workspace)/tasks/actions";
import { switchTimerAction } from "@/app/(workspace)/timer/actions";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FilterPill } from "@/components/ui/filter-pill";
import { buildTaskListUrl } from "@/lib/task-list";
import { formatDisplayCount } from "@/lib/presentation-format";
import type { TasksPageModel, TasksWorkbenchTab } from "../_lib/tasks-page-model";
import { TaskDrawerHostLazy } from "@/components/tasks/drawer/task-drawer-host-lazy";
import { TaskFilterBar } from "./task-filter-bar";
import { TaskList } from "./task-list";
import { TaskInboxPanel } from "./task-inbox-panel";

import { BacklogPreparation } from "./backlog-preparation";

export function TasksPageView({
  model,
  ownerId = null,
  favouriteAction,
  calendarOAuthNotice,
  dailySchedule,
  activeTabOverride,
  subtaskActions,
  commentActions,
}: {
  model: TasksPageModel;
  dailySchedule?: DailySchedule | null;
  ownerId?: string | null;
  favouriteAction?: (formData: FormData) => void | Promise<void>;
  calendarOAuthNotice?: { tone: "success" | "error"; message: string } | null;
  activeTabOverride?: TasksWorkbenchTab;
  subtaskActions: ComponentProps<typeof TaskDrawerHostLazy>["subtaskActions"];
  commentActions: ComponentProps<typeof TaskDrawerHostLazy>["commentActions"];
}) {
  const {
    parsed,
    projects,
    tasks,
    summary,
    returnPath,
    taskUrlFilters,
    selectedTask,
    selectedTaskId,
    selectedTaskError,
    selectedTaskSubtasks,
    selectedTaskAttachments,
    selectedTaskActivity,
    selectedTaskActivityHasMore,
    selectedTaskComments,
    selectedTaskCommentMentions,
    selectedTaskCommentError,
    selectedTaskPlanning,
    inboxIdeas,
    inboxIdeasError,
    inboxProjects,
  } = model;
  const blocks = dailySchedule?.blocks ?? [];
  const sessionOptions = blocks.filter((block) =>
    block.kind !== "break" && (block.status === "active" || block.status === "planned"),
  ).map(({ id, title }) => ({ id, title }));
  const blocksById = new Map(blocks.map(({ id, title }) => [id, { id, title }]));
  const taskSessions = Object.fromEntries((dailySchedule?.assignments ?? []).flatMap(({ task, blockId }) => {
    const block = blocksById.get(blockId);
    return block ? [[task.id, block] as const] : [];
  }));
  const serverActiveTab = activeTabOverride ?? parsed.activeTab;
  const [activeTab, setOptimisticActiveTab] = useOptimistic(serverActiveTab);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const taskUpdateError = parsed.taskUpdateError;
  const taskUpdateSuccess = parsed.taskUpdateSuccess;
  const taskUpdateTaskId = parsed.taskUpdateTaskId;

  const tabHref = (tab: "active" | "inbox" | "completed" | "archived") => {
    return buildTaskListUrl("/tasks", {
      ...taskUrlFilters,
      tab,
      task: undefined,
      taskMode: undefined,
      filters: taskUrlFilters.filters.filter((filter) => filter.field !== "status"),
    });
  };
  const syncedCalendarCount = tasks.filter((task) => Boolean(task.calendar_event_id)).length;
  const unsyncedCalendarCount = tasks.length - syncedCalendarCount;
  const backlogActive = activeTab === "inbox";
  const panelKey = backlogActive ? "backlog" : activeTab;

  const hasAnyTasks = summary.total > 0;
  const hasActiveFilters =
    parsed.view.filters.length > 0 ||
    parsed.view.search !== "" ||
    parsed.view.activeOnly ||
    Boolean(parsed.projectParam);
  const emptyState = (
    <EmptyState
      icon={ListChecks}
      title={
        activeTab === "archived"
          ? "No archived tasks"
          : hasAnyTasks
            ? "No tasks match current filters"
            : "No tasks yet"
      }
      description={
        activeTab === "archived"
          ? "Tasks you archive from the Active list remain here and can be restored."
          : hasAnyTasks
            ? "Reset one or more filters to bring the execution queue back into view."
            : "Create a task to start the execution queue."
      }
      action={
        hasAnyTasks && activeTab === "active" ? (
          <Link
            href="/tasks"
            className="btn-instrument btn-instrument-muted inline-flex h-8 items-center px-3 text-xs"
          >
            Reset filters
          </Link>
        ) : undefined
      }
    />
  );

  return (
    <div className="flex min-w-0 w-full flex-col gap-4">
      <Card clip className="w-full min-w-0 [--panel-pad:20px]">
        {calendarOAuthNotice ? (
          <p
            className="feedback-block m-5"
            role={calendarOAuthNotice.tone === "error" ? "alert" : "status"}
          >
            {calendarOAuthNotice.message}
          </p>
        ) : null}

        {taskUpdateSuccess ? (
          <p className="feedback-block m-5">{taskUpdateSuccess}</p>
        ) : null}

        <div
          key={panelKey}
          className={`motion-rise min-w-0 transition-opacity duration-150 ${isPending ? "opacity-70" : ""}`}
        >
          {backlogActive ? (
            <>
              <TaskInboxPanel
                key={ownerId ?? "anonymous"}
                ideas={inboxIdeas}
                projects={inboxProjects}
                ownerId={ownerId}
                loadError={inboxIdeasError}
                preparation={
                  ownerId ? <BacklogPreparation key={ownerId} ownerId={ownerId} /> : null
                }
              />
            </>
          ) : (
            <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--ega-divider)] px-5 py-2.5">
              <div
                className="flex flex-wrap items-center gap-1.5"
                aria-label="Task workbench tabs"
              >
                {(
                  [
                    { value: "active", label: "Active" },
                    { value: "completed", label: "Completed" },
                    { value: "archived", label: "Archived" },
                  ] as const
                ).map((tab) => (
                  <FilterPill
                    key={tab.value}
                    href={tabHref(tab.value)}
                    label={`${tab.label} ${formatDisplayCount(summary[tab.value] ?? 0)}`}
                    active={activeTab === tab.value}
                    ariaCurrent={activeTab === tab.value ? "page" : undefined}
                    prefetch={true}
                    onClick={(event) => {
                      if (
                        event.defaultPrevented ||
                        event.button !== 0 ||
                        event.metaKey ||
                        event.altKey ||
                        event.ctrlKey ||
                        event.shiftKey
                      ) {
                        return;
                      }
                      event.preventDefault();
                      const href = tabHref(tab.value);
                      startTransition(() => {
                        setOptimisticActiveTab(tab.value);
                        router.push(href, { scroll: false });
                      });
                    }}
                  />
                ))}
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-2.5 text-xs">
                <span
                  className="inline-flex items-center gap-1.5 font-mono text-[length:var(--text-meta)] tabular-nums text-[color:var(--ega-text-secondary)]"
                  data-testid="tasks-calendar-sync-summary"
                >
                  <span className="text-emerald-600 dark:text-emerald-400">
                    {formatDisplayCount(syncedCalendarCount)} synced
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {formatDisplayCount(unsyncedCalendarCount)} not synced
                  </span>
                </span>
                <Link
                  href="/settings?tab=integrations"
                  className="text-xs text-[color:var(--ega-text-secondary)] hover:text-[color:var(--ega-text)] hover:underline"
                >
                  Google Calendar settings
                </Link>
              </div>
            </div>

            {activeTab === "active" && model.inProgressCount > 3 ? (
              <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-xl border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] px-3.5 py-2 text-xs">
                <span className="inline-flex min-w-0 items-center gap-2 text-[color:var(--ega-text-secondary)]">
                  <span className="live-dot" aria-hidden="true" />
                  <span>
                    <span className="font-mono tabular-nums text-[color:var(--ega-text)]">
                      {model.inProgressCount}
                    </span>{" "}
                    tasks are in progress.
                  </span>
                </span>
                <Link
                  href="/tasks?status=in_progress"
                  className="shrink-0 font-medium text-[color:var(--ega-text)] hover:underline"
                >
                  Review work in progress
                </Link>
              </div>
            ) : null}

            <TaskFilterBar
              // The controls are uncontrolled (defaultValue), so a triage chip
              // navigation must remount them to show the new URL state.
              key={[
                parsed.view.search,
                parsed.activeStatus ?? "",
                parsed.projectParam ?? "",
                parsed.activeDueFilter,
                parsed.view.activeOnly ? "active" : "",
              ].join("|")}
              view={activeTab}
              search={parsed.view.search}
              status={parsed.activeStatus}
              project={parsed.projectParam}
              due={parsed.activeDueFilter}
              projects={projects}
              returnTo={buildTaskListUrl("/tasks", {
                tab: activeTab,
                task: taskUrlFilters.task,
                taskMode: taskUrlFilters.taskMode,
              })}
              ownerId={ownerId}
              goal={parsed.goalParam}
              task={taskUrlFilters.task}
              taskMode={taskUrlFilters.taskMode}
              hasActiveFilters={hasActiveFilters}
              activeTasksOnly={parsed.view.activeOnly}
            />

            {model.truncated || model.page > 1 ? (
              <nav aria-label="Task pages" className="flex flex-wrap items-center gap-3 px-5 py-2 text-sm">
                <span>{model.loadedCount} loaded · {model.filteredTotal} matches</span>
                {model.page > 1 ? (
                  <Link href={buildTaskListUrl("/tasks", { ...taskUrlFilters, tab: activeTab, page: model.page - 1 })}>Previous page</Link>
                ) : null}
                {model.hasNextPage ? (
                  <Link href={buildTaskListUrl("/tasks", { ...taskUrlFilters, tab: activeTab, page: model.page + 1 })}>Next page</Link>
                ) : null}
              </nav>
            ) : null}
            {tasks.length === 0 ? (
              emptyState
            ) : (
              <TaskList
                key={`${ownerId ?? "anonymous"}:${activeTab}`}
                tasks={tasks}
                returnTo={returnPath}
                view={activeTab}
                projects={projects}
                areas={model.areas}
                today={model.ownerToday}
                sessionOptions={sessionOptions}
                taskSessions={taskSessions}
                bulkActions={{
                  bulkFieldAction: bulkTaskFieldAction,
                  bulkArchiveAction: bulkTaskArchiveAction,
                  cancelAndArchiveAction: bulkTaskCancelAndArchiveAction,
                  undoCompletionAction: undoTaskCompletionAction,
                }}
                unarchiveAction={unarchiveTaskAction}
                cancelAndArchiveAction={cancelAndArchiveTaskAction}
                planTodayAction={planTaskForTodayAction}
                timerAction={activeTab === "active" ? switchTimerAction : undefined}
                quickRescheduleAction={quickRescheduleTaskAction}
                commentCounts={model.commentCounts}
                ownerId={ownerId}
                taskUpdateTaskId={taskUpdateTaskId}
                taskUpdateError={taskUpdateError}
              />
            )}
          </>
        )}
        </div>
      </Card>

      {selectedTaskId ? (
        <TaskDrawerHostLazy
          task={selectedTask}
          sessionOptions={sessionOptions}
          assignedSession={taskSessions[selectedTaskId]}
          loadFailed={selectedTaskError}
          updateDraftAction={updateTaskFieldDraftAction}
          ownerId={ownerId}
          subtasks={selectedTaskSubtasks}
          attachments={selectedTaskAttachments.data}
          attachmentsError={selectedTaskAttachments.errorMessage}
          activity={selectedTaskActivity}
          activityHasMore={selectedTaskActivityHasMore}
          comments={selectedTaskComments.comments}
          commentMentions={selectedTaskCommentMentions}
          commentsError={selectedTaskCommentError}
          commentActions={commentActions}
          isFavourite={Boolean(model.selectedTaskIsFavourite)}
          favouriteAction={favouriteAction}
          subtaskActions={subtaskActions}
          updateError={taskUpdateTaskId === selectedTaskId ? taskUpdateError : null}
          updateSuccess={taskUpdateTaskId === selectedTaskId ? taskUpdateSuccess : null}
          switchTimerAction={switchTimerAction}
          addDependencyAction={addTaskDependencyAction}
          removeDependencyAction={removeTaskDependencyAction}
          planning={selectedTaskPlanning}
          projectOptions={selectedTaskPlanning?.projectOptions ?? projects}
          updateInlineAction={updateTaskInlineAction}
          createReminderAction={createTaskReminderAction}
          cancelReminderAction={cancelTaskReminderAction}
          cancelAndArchiveAction={cancelAndArchiveTaskAction}
        />
      ) : null}
    </div>
  );
}
