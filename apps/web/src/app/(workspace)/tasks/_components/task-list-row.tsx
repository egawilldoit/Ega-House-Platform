"use client";

import { memo, type CSSProperties, type FormEvent } from "react";

import { TaskSessionSelector, type TaskSessionOption } from "@/components/tasks/task-session-selector";
import Link from "next/link";
import { Archive, Ban, CalendarCheck2, CalendarClock, CalendarDays, CalendarOff, Check, MessageSquare, Play, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { OverflowTitle } from "@/components/ui/overflow-title";
import { PriorityIcon } from "@/components/ui/priority-icon";
import { PropertyPill } from "@/components/ui/property-pill";
import type { MenuListItem } from "@/components/ui/menu-list";
import { StatusBadge } from "@/components/ui/status-badge";
import { StatusIcon, taskStatusLabel } from "@/components/ui/status-icon";
import { TaskDueDateLabel } from "@/components/tasks/task-due-date-label";
import { formatTaskScheduleSummary } from "@/lib/calendar-schedule-draft";
import { TASK_STATUS_KEY_MAP } from "@/lib/keyboard-shortcuts";
import { buildTaskDrawerLink } from "@/lib/task-drawer-url";
import { TASK_QUICK_RESCHEDULE_OPTIONS, isTaskQuickReschedulePreset, type TaskQuickReschedulePreset } from "@/lib/task-quick-reschedule";
import type { NormalizedTaskRow } from "@/lib/services/task-read-service";
import { TASK_PRIORITY_VALUES, formatTaskToken, isTaskCanceledStatus, isTaskCompletedStatus, isTaskStatus, type TaskPriority } from "@/lib/task-domain";

/** The drawer's explicit status map supplies the row menu's shortcut hints. */
const STATUS_MENU_ITEMS: MenuListItem[] = Object.entries(TASK_STATUS_KEY_MAP).map(
  ([key, status]) => ({
    id: status,
    label: taskStatusLabel(status),
    description: key,
    icon: <StatusIcon status={status} decorative />,
  }),
);

const RESCHEDULE_MENU_ITEMS: MenuListItem[] = TASK_QUICK_RESCHEDULE_OPTIONS.map(
  (option) => ({ id: option.id, label: option.label }),
);

export type TaskListRowTask = NormalizedTaskRow & {
  inheritedArchive?: { kind: "project" | "goal"; id: string; name: string; slug: string | null } | null;
};

type TaskListRowProps = {
  task: TaskListRowTask;
  view: "active" | "completed" | "archived";
  returnTo: string;
  today?: string;
  groupLabel: string;
  commentCount: number;
  rowError: string | null;
  selected: boolean;
  selectionActive: boolean;
  sessionOptions: TaskSessionOption[];
  assignedSession?: TaskSessionOption;
  accountTimeZone: string;
  isPending: boolean;
  introActive: boolean;
  motionDelay: string;
  planTodayAction?: (formData: FormData) => void | Promise<void>;
  timerAction?: (formData: FormData) => void | Promise<void>;
  cancelAndArchiveAction?: (formData: FormData) => void | Promise<void>;
  unarchiveAction?: (formData: FormData) => void | Promise<void>;
  onToggleComplete: (task: TaskListRowTask) => void;
  onToggleSelect: (id: string) => void;
  onOpenDrawer?: (taskId: string) => void;
  onSetStatus: (task: TaskListRowTask, status: string) => void;
  onReschedule: (task: TaskListRowTask, preset: TaskQuickReschedulePreset) => void;
  onArchive: (task: TaskListRowTask) => void;
  onCancelArchiveSubmit: (taskId: string, event: FormEvent<HTMLFormElement>) => void;
};

function isPriority(value: string): value is TaskPriority {
  return (TASK_PRIORITY_VALUES as readonly string[]).includes(value);
}

/**
 * One task row. Memoized: props are primitive/stable-handler based, so
 * toggling selection or hovering one row never re-renders its neighbours.
 * Keyboard navigation stays on the parent <ul> (rows keep data-task-row).
 */
export const TaskListRow = memo(function TaskListRow({
  task,
  view,
  returnTo,
  today,
  groupLabel,
  commentCount,
  rowError,
  selected,
  selectionActive,
  sessionOptions,
  assignedSession,
  accountTimeZone,
  isPending,
  introActive,
  motionDelay,
  planTodayAction,
  timerAction,
  cancelAndArchiveAction,
  unarchiveAction,
  onToggleComplete,
  onToggleSelect,
  onSetStatus,
  onReschedule,
  onArchive,
  onCancelArchiveSubmit,
}: TaskListRowProps) {
  const completed = isTaskCompletedStatus(task.status);
  const inherited = task.inheritedArchive;
  const ancestorHref = inherited?.kind === "goal"
    ? `/goals?view=archived&goal=${inherited.id}#goal-${inherited.id}`
    : inherited?.slug ? `/tasks/projects/${encodeURIComponent(inherited.slug)}?view=archived`
      : "/tasks/projects?view=archived";
  const drawerHref = buildTaskDrawerLink(returnTo, task.id);
  const priority = isPriority(task.priority) ? task.priority : "medium";
  const statusValue = isTaskStatus(task.status) ? task.status : "todo";
  const projectName = task.projects?.name ?? "No project";
  // A project group header already names the project; repeating it on
  // every row is noise, not information.
  const showProjectBadge = groupLabel !== projectName;
  const canceled = isTaskCanceledStatus(task.status);
  const scheduleSummary = formatTaskScheduleSummary(
    task.scheduled_start_at,
    task.scheduled_end_at,
    task.planned_for_date,
    new Date(),
    accountTimeZone,
  );
  const calendarSynced = Boolean(task.calendar_event_id);
  const calendarSyncPending = Boolean(
    !calendarSynced && scheduleSummary && task.calendar_sync_enabled && !completed,
  );
  const calendarSyncOptedIn = calendarSynced || calendarSyncPending;

  return (
    <li
      key={task.id}
      id={`task-${task.id}`}
      data-task-row
      data-row-done={completed || undefined}
      data-selected={selected || undefined}
      tabIndex={0}
      style={{
        "--motion-delay": motionDelay,
      } as CSSProperties}
      className={`group ${introActive ? "motion-rise " : ""}flex scroll-mt-24 flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-2.5 transition-colors duration-[120ms] focus:outline-2 focus:outline-offset-[-2px] focus:outline-[var(--ega-focus-outline)] hover:bg-[var(--ega-surface-hover)] max-[761px]:items-start`}
    >
      {view === "active" ? (
        <label className="relative inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center">
          <input
            type="checkbox"
            checked={completed}
            disabled={isPending}
            onChange={() => onToggleComplete(task)}
            aria-label={
              completed
                ? `Mark ${task.title} not complete`
                : `Mark ${task.title} complete`
            }
            className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            data-testid={`task-status-${task.id}`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border transition-colors duration-[var(--duration-fast)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--ega-accent)] ${
              completed
                ? "motion-check border-[var(--ega-ink)] bg-[var(--ega-ink)] text-[color:var(--ega-on-ink)]"
                : "border-[var(--ega-control-border)] bg-[var(--ega-surface)] text-transparent group-hover:border-[var(--ega-text-tertiary)]"
            }`}
          >
            <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
          </span>
        </label>
      ) : null}
      {inherited ? null : (
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(task.id)}
          aria-label={`Select ${task.title}`}
          className={`h-4 w-4 shrink-0 transition-opacity duration-[var(--duration-fast)] focus-visible:opacity-100 ${
            selected || selectionActive
              ? "opacity-100"
              : "opacity-25 group-hover:opacity-100"
          }`}
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            className={`min-w-0 truncate text-sm font-medium ${
              completed
                ? "text-[color:var(--ega-text-tertiary)] line-through"
                : "text-[color:var(--ega-text)]"
            }`}
          >
            <OverflowTitle title={task.title} className="block truncate">
              {task.title}
            </OverflowTitle>
          </span>
          {showProjectBadge ? <Badge tone="muted">{projectName}</Badge> : null}
          {assignedSession ? <Badge tone="muted">Today · {assignedSession.title}</Badge>
            : today && task.planned_for_date === today ? <Badge tone="muted">Today</Badge> : null}
          {task.status === "in_progress" ? (
            <span className="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-[var(--radius-xs)] border border-[color:var(--ega-accent)] bg-[var(--ega-surface)] px-2 text-[length:var(--text-meta)] font-medium leading-none text-[color:var(--ega-accent)]">
              <span className="live-dot !mr-0 !bg-[var(--ega-accent)]" aria-hidden="true" />
              In progress
            </span>
          ) : null}
          {inherited ? (
            <Badge tone="muted">
              <Link href={ancestorHref} className="underline">Archived with {inherited.name}</Link>
            </Badge>
          ) : view === "archived" ? (
            canceled ? (
              <StatusBadge status="canceled" />
            ) : (
              <Badge tone="muted">Archived</Badge>
            )
          ) : null}
        </div>
        {rowError ? (
          <p role="alert" className="text-[length:var(--text-meta)] text-[color:var(--status-overdue)]">
            {rowError}
          </p>
        ) : null}
      </div>

      {scheduleSummary ? (
        <span
          className="inline-flex items-center gap-1.5 font-mono text-[length:var(--text-meta)] tabular-nums text-[color:var(--ega-text-secondary)]"
          title={
            calendarSyncOptedIn
              ? "Calendar sync enabled"
              : "Scheduled time block (calendar sync off)"
          }
          data-testid={`task-schedule-${task.id}`}
        >
          <CalendarDays
            className={`h-3.5 w-3.5 shrink-0 ${
              calendarSyncOptedIn
                ? "text-[color:var(--ega-text-secondary)]"
                : "text-[color:var(--ega-text-tertiary)] opacity-60"
            }`}
            aria-hidden="true"
          />
          <span>{scheduleSummary}</span>
        </span>
      ) : null}

      <span
        className={`inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[var(--radius-xs)] border px-2 text-[length:var(--text-meta)] font-medium leading-none ${
          calendarSynced
            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : calendarSyncPending
              ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              : "border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] text-[color:var(--ega-text-tertiary)]"
        }`}
        title={
          calendarSynced
            ? "Synced to Google Calendar"
            : calendarSyncPending
              ? "Enabled for Google Calendar — waiting for sync"
              : "Not synced to Google Calendar"
        }
        data-testid={`task-calendar-sync-${task.id}`}
        data-calendar-sync-state={calendarSynced ? "synced" : calendarSyncPending ? "pending" : "not_synced"}
      >
        {calendarSynced ? (
          <>
            <CalendarCheck2 className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Synced</span>
          </>
        ) : calendarSyncPending ? (
          <>
            <CalendarClock className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Pending sync</span>
          </>
        ) : (
          <>
            <CalendarOff className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Not synced</span>
          </>
        )}
      </span>

      <span className="flex items-center gap-1 font-mono text-[length:var(--text-meta)] tabular-nums text-[color:var(--ega-text-secondary)]">
        <StatusIcon status={statusValue} decorative />
        {task.due_date ? (
          <TaskDueDateLabel dueDate={task.due_date} status={task.status} />
        ) : !scheduleSummary ? (
          <span className="text-[color:var(--ega-text-tertiary)]">
            No due date
          </span>
        ) : null}
      </span>

      {commentCount > 0 ? (
        <Badge
          tone="muted"
          className="shrink-0 gap-1 tabular-nums"
          title={`${commentCount} comment${commentCount === 1 ? "" : "s"}`}
          data-testid={`task-comments-${task.id}`}
        >
          <MessageSquare className="h-3 w-3" aria-hidden="true" />
          <span>{commentCount}</span>
          <span className="sr-only">
            {commentCount === 1 ? " comment" : " comments"}
          </span>
        </Badge>
      ) : null}

      <span
        className="flex min-w-[76px] shrink-0 items-center justify-end gap-1 font-mono text-[length:var(--text-meta)] tabular-nums text-[color:var(--ega-text-secondary)]"
        title={`${formatTaskToken(priority)} priority`}
      >
        <PriorityIcon priority={priority} decorative />
        {formatTaskToken(priority)}
      </span>

      {view === "active" ? <span
        role="group"
        aria-label={`Quick actions for ${task.title}`}
        data-testid={`task-quick-actions-${task.id}`}
        className="flex shrink-0 translate-x-1 items-center gap-0.5 opacity-0 transition-[opacity,transform] duration-[var(--duration-fast)] motion-reduce:translate-x-0 motion-reduce:transition-none group-hover:translate-x-0 group-hover:opacity-100 group-focus-within:translate-x-0 group-focus-within:opacity-100 max-[761px]:translate-x-0 max-[761px]:opacity-100"
      >
        <TaskSessionSelector taskId={task.id} options={sessionOptions} assigned={assignedSession} />
        {planTodayAction && task.planned_for_date !== today ? (
          <form action={planTodayAction}>
            <input type="hidden" name="taskId" value={task.id} />
            <input type="hidden" name="returnTo" value={returnTo} />
            <Button type="submit" variant="ghost" size="sm">Plan today</Button>
          </form>
        ) : null}
        {timerAction && view === "active" && !completed ? (
          <form action={timerAction} className="shrink-0">
            <input type="hidden" name="taskId" value={task.id} />
            <input type="hidden" name="returnTo" value={returnTo} />
            <button
              type="submit"
              aria-label={`Start timer for ${task.title}`}
              title={`Start timer for ${task.title}`}
              className="inline-flex h-6 w-6 items-center justify-center rounded-[var(--radius-sm)] text-[color:var(--ega-text-tertiary)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--ega-surface-hover)] hover:text-[color:var(--ega-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ega-focus-outline)]"
              data-testid={`task-start-timer-${task.id}`}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </form>
        ) : null}

        <PropertyPill
          label={`Reschedule ${task.title}`}
          value={null}
          items={RESCHEDULE_MENU_ITEMS}
          onSelect={(item) => {
            if (isTaskQuickReschedulePreset(item.id)) {
              onReschedule(task, item.id);
            }
          }}
          displayValue={
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
          }
          triggerLabel={`Reschedule ${task.title}`}
          disabled={isPending}
          className="h-6 px-1"
          contentClassName="min-w-[9rem]"
        />

        <PropertyPill
          label={`Status for ${task.title}`}
          value={statusValue}
          items={STATUS_MENU_ITEMS}
          onSelect={(item) => onSetStatus(task, item.id)}
          displayValue={<StatusIcon status={statusValue} decorative />}
          triggerLabel={`Change status for ${task.title} (${taskStatusLabel(statusValue)})`}
          disabled={isPending}
          className="h-6 px-1"
        />

        {view === "active" && !completed && !inherited && cancelAndArchiveAction ? (
          <form
            action={cancelAndArchiveAction}
            className="shrink-0"
            onSubmit={(event) => onCancelArchiveSubmit(task.id, event)}
          >
            <input type="hidden" name="taskId" value={task.id} />
            <input type="hidden" name="returnTo" value={returnTo} />
            <button
              type="submit"
              aria-label="Cancel and archive task"
              title={`Cancel and archive ${task.title}`}
              className="inline-flex h-6 w-6 items-center justify-center rounded-[var(--radius-sm)] text-[color:var(--ega-text-tertiary)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--status-overdue-bg)] hover:text-[color:var(--status-overdue)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ega-focus-outline)]"
              data-testid={`task-cancel-archive-${task.id}`}
            >
              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </form>
        ) : null}

        {view === "active" ? (
          <button
            type="button"
            onClick={() => onArchive(task)}
            disabled={isPending}
            aria-label={`Archive ${task.title}`}
            title={`Archive ${task.title}`}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[var(--radius-sm)] text-[color:var(--ega-text-tertiary)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--ega-surface-hover)] hover:text-[color:var(--ega-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ega-focus-outline)] disabled:cursor-not-allowed disabled:opacity-50"
            data-testid={`task-archive-${task.id}`}
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </span> : null}

      {view === "completed" ? (
        <Button type="button" variant="secondary" size="sm" disabled={isPending}
          onClick={() => onToggleComplete(task)}>Reopen</Button>
      ) : null}
      {view === "archived" && !inherited && unarchiveAction ? (
        <form action={unarchiveAction} className="flex shrink-0">
          <input type="hidden" name="taskId" value={task.id} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            className="h-7 px-2 text-xs"
            aria-label={`Restore ${task.title}`}
            data-testid={`task-restore-${task.id}`}
          >
            <RotateCcw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Restore
          </Button>
        </form>
      ) : null}

      <Link
        href={drawerHref}
        scroll={false}
        className="inline-flex h-7 shrink-0 items-center rounded-[var(--radius-sm)] border border-[var(--ega-border)] bg-[var(--ega-surface)] px-2 text-[length:var(--text-meta)] font-medium text-[color:var(--ega-text-secondary)] transition-colors duration-[var(--duration-fast)] hover:border-[var(--ega-text-tertiary)] hover:bg-[var(--ega-surface-hover)] hover:text-[color:var(--ega-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ega-focus-outline)]"
        aria-label={`Open ${task.title} details`}
        data-testid={`task-details-open-${task.id}`}
      >
        Details
      </Link>

    </li>
  );
});
