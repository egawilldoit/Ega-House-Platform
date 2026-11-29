import Link from "next/link";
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
  quickRescheduleTaskAction,
} from "@/app/(workspace)/tasks/actions";
import { switchTimerAction } from "@/app/(workspace)/timer/actions";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FilterPill } from "@/components/ui/filter-pill";
import { buildTaskListUrl } from "@/lib/task-list";
import { isTaskCompletedStatus } from "@/lib/task-domain";
import { formatDisplayCount } from "@/lib/presentation-format";
import type { TasksPageModel } from "../_lib/tasks-page-model";
import { buildTaskTriageChips } from "../_lib/task-triage-chips";
import { TaskDrawerHost } from "@/components/tasks/drawer/task-drawer-host";
import { TASK_SUBTASK_ACTIONS } from "@/lib/task-subtask-actions";
import { TASK_COMMENT_ACTIONS } from "@/lib/task-comment-actions";
import { TaskFilterBar } from "./task-filter-bar";
import { TaskList } from "./task-list";
import { TaskInboxPanel } from "./task-inbox-panel";
import { TaskCalendarSyncPanel } from "@/components/tasks/task-calendar-sync-panel";
import type { CalendarSyncStatusView } from "@ega/application/calendar-sync/service";

/**
 * Lean Tasks workbench.
 *
 * Three scope tabs (Active / Inbox / Archived), one four-control filter bar and
 * one semantic task list. Every edit entry point opens the canonical
 * TaskDrawerHost; the list itself only completes, selects and archives.
 */
export function TasksPageView({
  model,
  ownerId = null,
  favouriteAction,
  calendarSyncStatus,
  calendarOAuthNotice,
}: {
  model: TasksPageModel;
  ownerId?: string | null;
  favouriteAction?: (formData: FormData) => void | Promise<void>;
  calendarSyncStatus?: CalendarSyncStatusView;
  calendarOAuthNotice?: { tone: "success" | "error"; message: string } | null;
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
  const { activeTab } = parsed;
  const taskUpdateError = parsed.taskUpdateError;
  const taskUpdateSuccess = parsed.taskUpdateSuccess;
  const taskUpdateTaskId = parsed.taskUpdateTaskId;

  const tabHref = (tab: "active" | "inbox" | "completed" | "archived") => {
    return buildTaskListUrl("/tasks", {
      ...taskUrlFilters,
      tab,
      filters: taskUrlFilters.filters.filter((filter) => filter.field !== "status"),
    });
  };

  const hasAnyTasks = summary.total > 0;
  const hasActiveFilters =
    parsed.view.filters.length > 0 ||
    parsed.view.search !== "" ||
    parsed.view.activeOnly ||
    Boolean(parsed.projectParam);
  const triageChips =
    activeTab === "active"
      ? buildTaskTriageChips({
          basePath: "/tasks",
          filters: { ...taskUrlFilters, activeTasks: parsed.view.activeOnly },
          activeStatus: parsed.activeStatus,
          activeDueFilter: parsed.activeDueFilter,
          counts: {
            // `tasks=active` excludes completed work, so the count matches the
            // list the chip links to.
            active: tasks.filter((task) => !isTaskCompletedStatus(task.status)).length,
            inProgress: model.inProgressCount,
            overdue: model.overdueCount,
            dueToday: model.dueTodayCount,
            blocked: model.blockedCount,
          },
        })
      : [];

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
    <div className="flex min-w-0 flex-col gap-4">
      {calendarSyncStatus && activeTab === "active" ? (
        <TaskCalendarSyncPanel initialStatus={calendarSyncStatus} />
      ) : null}

      {calendarOAuthNotice ? (
        <p
          className={calendarOAuthNotice.tone === "error" ? "feedback-block" : "feedback-block"}
          role={calendarOAuthNotice.tone === "error" ? "alert" : "status"}
        >
          {calendarOAuthNotice.message}
        </p>
      ) : null}

      <Card clip>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--ega-divider)] px-[18px] py-3">
          <div
            className="flex flex-wrap items-center gap-1.5"
            aria-label="Task workbench tabs"
          >
            {(
              [
                { value: "active", label: "Active" },
                { value: "inbox", label: "Inbox" },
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
              />
            ))}
          </div>

          <div
            className="flex min-w-0 flex-wrap items-center gap-1.5"
            data-testid="tasks-summary"
            role="group"
            aria-label="Task triage filters"
          >
            {activeTab === "active" ? (
              triageChips.map((chip) => (
                <FilterPill
                  key={chip.key}
                  href={chip.href}
                  label={`${chip.label} ${formatDisplayCount(chip.count)}`}
                  active={chip.active}
                  ariaCurrent={chip.active ? "page" : undefined}
                />
              ))
            ) : (
              <span className="min-w-0 truncate text-[length:var(--text-meta)] tabular-nums text-[color:var(--ega-text-tertiary)]">
                {activeTab === "inbox"
                  ? `${formatDisplayCount(inboxIdeas.length)} captured`
                  : `${formatDisplayCount(summary.active)} active · ${formatDisplayCount(
                      model.inProgressCount,
                    )} in progress · ${formatDisplayCount(model.overdueCount)} overdue`}
              </span>
            )}
          </div>
        </div>

        {taskUpdateSuccess ? (
          <p className="feedback-block m-[18px]">{taskUpdateSuccess}</p>
        ) : null}

        {activeTab === "inbox" ? (
          <TaskInboxPanel
            key={ownerId ?? "anonymous"}
            ideas={inboxIdeas}
            projects={inboxProjects}
            ownerId={ownerId}
            loadError={inboxIdeasError}
          />
        ) : (
          <>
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
              returnTo={activeTab === "archived" ? tabHref("archived") : "/tasks"}
              hasActiveFilters={hasActiveFilters}
              activeTasksOnly={parsed.view.activeOnly}
            />

            {model.truncated || model.page > 1 ? (
              <nav aria-label="Task pages" className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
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
                key={activeTab}
                tasks={tasks}
                returnTo={returnPath}
                view={activeTab === "archived" ? "archived" : "active"}
                bulkActions={{
                  bulkFieldAction: bulkTaskFieldAction,
                  bulkArchiveAction: bulkTaskArchiveAction,
                }}
                unarchiveAction={unarchiveTaskAction}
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
      </Card>

      {selectedTaskId ? (
        <TaskDrawerHost
          task={selectedTask}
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
          commentActions={TASK_COMMENT_ACTIONS}
          isFavourite={Boolean(model.selectedTaskIsFavourite)}
          favouriteAction={favouriteAction}
          subtaskActions={TASK_SUBTASK_ACTIONS}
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
        />
      ) : null}
    </div>
  );
}
