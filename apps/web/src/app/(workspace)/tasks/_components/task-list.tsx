"use client";

import type { TaskSessionOption } from "@/components/tasks/task-session-selector";
import { TaskListBulkBar } from "./task-list-bulk-bar";
import { TaskListGroupHeader } from "./task-list-group-header";
import { TaskListRow } from "./task-list-row";

import {
  Fragment,
  useCallback,
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";

import { useUndoToast } from "@/components/ui/use-undo-toast";
import { useDisplayTimezone } from "@/lib/hooks/use-display-timezone";
import {
  SHORTCUT_SEQUENCE_TIMEOUT_MS,
  TASK_PRIORITY_KEY_MAP,
  TASK_PRIORITY_SEQUENCE,
  TASK_STATUS_KEY_MAP,
  isEditableShortcutTarget,
  readCharacterShortcutsEnabled,
} from "@/lib/keyboard-shortcuts";
import { buildTaskDrawerLink } from "@/lib/task-drawer-url";
import type { TaskQuickReschedulePreset } from "@/lib/task-quick-reschedule";
import type { BulkTaskResult } from "@/lib/services/task-bulk-service";
import type { NormalizedTaskRow } from "@/lib/services/task-read-service";
import {
  isTaskCompletedStatus,
  type TaskPriority,
} from "@/lib/task-domain";

type TaskListBulkActions = {
  bulkFieldAction: (input: {
    taskIds: string[];
    field: string;
    value: string;
    returnTo?: string;
    receiptForCompletion?: boolean;
  }) => Promise<BulkTaskResult>;
  undoCompletionAction?: typeof import("../actions").undoTaskCompletionAction;
  bulkArchiveAction: (input: {
    taskIds: string[];
    archived: boolean;
    returnTo?: string;
  }) => Promise<BulkTaskResult>;
  cancelAndArchiveAction?: (input: {
    taskIds: string[];
    returnTo?: string;
  }) => Promise<BulkTaskResult>;
};

export type QuickRescheduleActionResult = {
  errorMessage: string | null;
  successMessage: string | null;
  date: string | null;
};

type QuickRescheduleAction = (input: {
  taskId: string;
  preset: TaskQuickReschedulePreset;
  returnTo?: string;
}) => Promise<QuickRescheduleActionResult>;

type ListTask = NormalizedTaskRow & {
  inheritedArchive?: { kind: "project" | "goal"; id: string; name: string; slug: string | null } | null;
};

type TaskListProps = {
  sessionOptions?: TaskSessionOption[];
  taskSessions?: Record<string, TaskSessionOption>;
  tasks: ListTask[];
  projects?: { id: string; name: string; area_id: string | null }[];
  areas?: { id: string; name: string; color: string | null }[];
  today?: string;
  returnTo: string;
  view: "active" | "completed" | "archived";
  bulkActions: TaskListBulkActions;
  planTodayAction?: (formData: FormData) => void | Promise<void>;
  unarchiveAction?: (formData: FormData) => void | Promise<void>;
  /** Cancel a row and archive it in one owner-scoped write. */
  cancelAndArchiveAction?: (formData: FormData) => void | Promise<void>;
  /** One-click ▶ start; the timer action switches any running session. */
  timerAction?: (formData: FormData) => void | Promise<void>;
  /** Row quick reschedule; the server resolves the owner-local date. */
  quickRescheduleAction: QuickRescheduleAction;
  /** Owner-scoped comment counts for the loaded rows. */
  commentCounts?: Record<string, number>;
  /** Owner for the character-shortcut preference. */
  ownerId?: string | null;
  taskUpdateTaskId?: string | null;
  taskUpdateError?: string | null;
};

function summarize(result: BulkTaskResult) {
  const failed = result.results.filter((entry) => entry.outcome !== "applied").length;
  const base =
    result.applied === 1 ? "1 task updated." : `${result.applied} tasks updated.`;
  return failed > 0 ? `${base} ${failed} could not be updated.` : base;
}


/**
 * Lean, semantic task list.
 *
 * The row is the unit of work: a status checkbox completes it, the title link
 * opens the canonical drawer, and an explicit selection supports bulk Complete
 * and Archive/Restore. Arrow keys move between rows; Enter opens the drawer and
 * Space toggles selection, so the list is fully keyboard operable without a
 * grid or inline-editing machinery.
 */
export function TaskList({
  sessionOptions = [],
  taskSessions = {},
  tasks,
  projects,
  areas,
  today,
  returnTo,
  view,
  bulkActions,
  unarchiveAction,
  cancelAndArchiveAction,
  planTodayAction,
  timerAction,
  quickRescheduleAction,
  commentCounts = {},
  ownerId = null,
  taskUpdateTaskId = null,
  taskUpdateError = null,
}: TaskListProps) {
  const router = useRouter();
  const accountTimeZone = useDisplayTimezone();
  const { showUndo } = useUndoToast();
  const listRef = useRef<HTMLUListElement | null>(null);
  const prioritySequenceRef = useRef<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const [calendarSyncFilter, setCalendarSyncFilter] = useState<"all" | "synced" | "not_synced">("all");
  const [message, setMessage] = useState<string | null>(null);
  // Owner-scoped preference for character shortcuts that mutate data (WCAG 2.2).
  const [shortcutsEnabled] = useState(() =>
    typeof window === "undefined"
      ? true
      : readCharacterShortcutsEnabled(window.localStorage, ownerId),
  );
  // Tasks completed from this list leave it immediately. Hiding is keyed by the
  // list URL so a completed task only disappears from the query it was
  // completed in; the Undo toast owns the inverse.
  const [hiddenByList, setHiddenByList] = useState<Record<string, string[]>>({});
  // Entrance animation only for the initial mount window (max stagger 180ms +
  // 180ms duration). Dropping the class afterwards means in-place updates —
  // complete/cancel/inline edits streamed back by revalidated actions — never
  // replay .motion-rise on rows/groups that are already on screen.
  const [introActive, setIntroActive] = useState(true);
  useEffect(() => {
    const timeoutId = window.setTimeout(() => setIntroActive(false), 400);
    return () => window.clearTimeout(timeoutId);
  }, []);
  const [pendingRemovedIds, addPendingRemoved] = useOptimistic<string[], string>(
    [],
    (current, id) => (current.includes(id) ? current : [...current, id]),
  );
  const [isPending, startTransition] = useTransition();

  const hiddenTaskIds = [...(hiddenByList[returnTo] ?? []), ...pendingRemovedIds];
  const projectsById = new Map(projects?.map((project) => [project.id, project]));
  const areasById = new Map(areas?.map((area) => [area.id, area]));
  const groups = new Map<string, { label: string; color: string | null; tasks: ListTask[] }>();
  const nonHiddenTasks = tasks.filter((task) => !hiddenTaskIds.includes(task.id));
  const syncedCount = nonHiddenTasks.filter((task) => Boolean(task.calendar_event_id)).length;
  const notSyncedCount = nonHiddenTasks.length - syncedCount;
  for (const task of nonHiddenTasks) {
    const isSynced = Boolean(task.calendar_event_id);
    if (calendarSyncFilter === "synced" && !isSynced) continue;
    if (calendarSyncFilter === "not_synced" && isSynced) continue;
    const project = view === "active" ? projectsById.get(task.project_id) : undefined;
    const area = project?.area_id ? areasById.get(project.area_id) : undefined;
    const key = area ? `area:${area.id}` : project ? `project:${project.id}` : "tasks";
    let group = groups.get(key);
    if (!group) {
      group = { label: area?.name ?? project?.name ?? "", color: area?.color ?? null, tasks: [] };
      groups.set(key, group);
    }
    group.tasks.push(task);
  }
  const visibleTasks = [...groups].flatMap(([key, group]) => collapsedGroups.includes(key) ? [] : group.tasks);
  const visibleIds = visibleTasks.filter((task) => !task.inheritedArchive).map((task) => task.id);
  const selectedVisibleIds = selectedIds.filter((id) => visibleIds.includes(id));
  const allSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggle = useCallback((id: string) => {
    setSelectedIds((current) =>
      current.includes(id)
        ? current.filter((entry) => entry !== id)
        : [...current, id],
    );
  }, []);

  const runBulk = useCallback(
    (operation: () => Promise<BulkTaskResult>, clearAfter = true) => {
      setMessage(null);
      startTransition(async () => {
        const result = await operation();
        setMessage(result.errorMessage ?? summarize(result));
        if (result.applied > 0) {
          if (clearAfter) setSelectedIds([]);
          // The bulk action already revalidated this route; its response
          // streams the updated list back without a second refresh.
        }
      });
    },
    [],
  );

  const showTask = useCallback(
    (taskId: string) => {
      setHiddenByList((current) => ({
        ...current,
        [returnTo]: (current[returnTo] ?? []).filter((id) => id !== taskId),
      }));
    },
    [returnTo],
  );

  const hideTask = useCallback(
    (taskId: string) => {
      addPendingRemoved(taskId);
      setHiddenByList((current) => {
        const ids = current[returnTo] ?? [];
        return {
          ...current,
          [returnTo]: ids.includes(taskId) ? ids : [...ids, taskId],
        };
      });
    },
    [returnTo, addPendingRemoved],
  );

  /**
   * Complete one row from the Active list.
   *
   * The row leaves the list immediately. The server still owns the write, and
   * the Undo toast only reports success after an authorised inverse really
   * applied; a rejected write restores the row and shows its error instead.
   */
  const completeTask = useCallback(
    (task: NormalizedTaskRow) => {
      setMessage(null);
      startTransition(async () => {
        hideTask(task.id);
        const result = await bulkActions.bulkFieldAction({
          taskIds: [task.id],
          field: "status",
          value: "done",
          receiptForCompletion: true,
          returnTo,
        });
        if (result.applied === 0) {
          showTask(task.id);
          setMessage(result.errorMessage ?? summarize(result));
          return;
        }
        const { completion, operationId } = result;
        const undoCompletion = bulkActions.undoCompletionAction;
        if (!completion || !operationId || !undoCompletion) {
          setMessage(`Task completed: ${task.title}`);
          return;
        }
        showUndo({
          message: `Task completed: ${task.title}`,
          undo: async () => {
            const reverted = await undoCompletion({
              taskId: task.id,
              ...completion,
              operationId,
              returnTo,
            });
            if (reverted === "success") {
              showTask(task.id);
            }
            return reverted;
          },
        });
      });
    },
    [bulkActions, hideTask, returnTo, showTask, showUndo],
  );

  const toggleComplete = useCallback(
    (task: NormalizedTaskRow) => {
      const completed = isTaskCompletedStatus(task.status);
      if (!completed && view === "active") {
        completeTask(task);
        return;
      }
      runBulk(
        () =>
          bulkActions.bulkFieldAction({
            taskIds: [task.id],
            field: "status",
            value: completed ? "todo" : "done",
            returnTo,
          }),
        false,
      );
    },
    [bulkActions, completeTask, returnTo, runBulk, view],
  );

  const runCompleteSelected = useCallback(() => {
    const targets = visibleTasks.filter(
      (task) =>
        selectedVisibleIds.includes(task.id) &&
        !isTaskCompletedStatus(task.status),
    );
    if (targets.length === 0) return;
    runBulk(() =>
      bulkActions.bulkFieldAction({
        taskIds: targets.map((task) => task.id),
        field: "status",
        value: "done",
        returnTo,
      }),
    );
  }, [bulkActions, returnTo, runBulk, selectedVisibleIds, visibleTasks]);

  const runArchiveSelected = useCallback(() => {
    const archived = view === "archived";
    runBulk(() =>
      bulkActions.bulkArchiveAction({
        taskIds: selectedVisibleIds,
        archived: !archived,
        returnTo,
      }),
    );
  }, [bulkActions, returnTo, runBulk, selectedVisibleIds, view]);

  const runCancelSelected = useCallback(() => {
    const action = bulkActions.cancelAndArchiveAction;
    if (!action) return;
    runBulk(() => {
      selectedVisibleIds.forEach(hideTask);
      return action({ taskIds: selectedVisibleIds, returnTo });
    });
  }, [bulkActions.cancelAndArchiveAction, hideTask, returnTo, runBulk, selectedVisibleIds]);

  /**
   * One authorized field write for a single row, shared by the status menu and
   * the list keyboard shortcuts so both report the server's real outcome.
   */
  const setTaskField = useCallback(
    (task: NormalizedTaskRow, field: "status" | "priority", value: string) => {
      runBulk(
        () =>
          bulkActions.bulkFieldAction({
            taskIds: [task.id],
            field,
            value,
            returnTo,
          }),
        false,
      );
    },
    [bulkActions, returnTo, runBulk],
  );

  const setTaskStatus = useCallback(
    (task: NormalizedTaskRow, status: string) => {
      if (status === task.status) return;
      if (status === "blocked" && !task.blocked_reason) {
        setMessage("Add a blocked reason in the task drawer before marking it blocked.");
        return;
      }
      if (status === "done" && view === "active") {
        completeTask(task);
        return;
      }
      setTaskField(task, "status", status);
    },
    [completeTask, setTaskField, view],
  );

  const setTaskPriority = useCallback(
    (task: NormalizedTaskRow, priority: TaskPriority) => {
      if (priority === task.priority) return;
      setTaskField(task, "priority", priority);
    },
    [setTaskField],
  );

  const rescheduleRow = useCallback(
    (task: NormalizedTaskRow, preset: TaskQuickReschedulePreset) => {
      setMessage(null);
      startTransition(async () => {
        const result = await quickRescheduleAction({
          taskId: task.id,
          preset,
          returnTo,
        });
        setMessage(
          result.errorMessage ??
            result.successMessage ??
            `Task rescheduled: ${task.title}`,
        );
      });
    },
    [quickRescheduleAction, returnTo],
  );

  const archiveRow = useCallback(
    (task: NormalizedTaskRow) => {
      setMessage(null);
      startTransition(async () => {
        const result = await bulkActions.bulkArchiveAction({
          taskIds: [task.id],
          archived: true,
          returnTo,
        });
        if (result.applied === 0) {
          setMessage(result.errorMessage ?? summarize(result));
          return;
        }
        setMessage(`Task archived: ${task.title}`);
      });
    },
    [bulkActions, returnTo],
  );

  useEffect(
    () => () => {
      if (prioritySequenceRef.current !== null) {
        window.clearTimeout(prioritySequenceRef.current);
        prioritySequenceRef.current = null;
      }
    },
    [],
  );

  const focusRow = (index: number) => {
    // Moving rows cancels a pending `p` sequence so the next digit cannot set
    // the priority of a different task.
    if (prioritySequenceRef.current !== null) {
      window.clearTimeout(prioritySequenceRef.current);
      prioritySequenceRef.current = null;
    }
    const rows = listRef.current?.querySelectorAll<HTMLElement>("[data-task-row]");
    const row = rows?.[index];
    if (!row) return;
    // Programmatic focus after j/k must not leave the row off screen.
    row.focus();
    row.scrollIntoView?.({ block: "nearest" });
  };

  // j/k start list navigation from the page, not only from an already focused
  // row. Editable controls and modal/menu scopes keep their own keyboard.
  useEffect(() => {
    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      if (event.key !== "j" && event.key !== "k") return;
      if (!readCharacterShortcutsEnabled(window.localStorage, ownerId)) return;
      if (isEditableShortcutTarget(event.target)) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body) return;
      if (
        typeof document !== "undefined" &&
        document.querySelector("[role='dialog'], [role='menu'], [role='listbox']")
      ) {
        return;
      }

      const rows = Array.from(
        listRef.current?.querySelectorAll<HTMLElement>("[data-task-row]") ?? [],
      );
      if (rows.length === 0) return;

      event.preventDefault();
      const row = event.key === "j" ? rows[0] : rows[rows.length - 1];
      row.focus();
      row.scrollIntoView?.({ block: "nearest" });
    };

    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [ownerId]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLUListElement>) => {
    const target = event.target as HTMLElement;
    const editable =
      target.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(target.tagName);
    if (editable || isEditableShortcutTarget(target) || event.defaultPrevented ||
        event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    if (["j", "k", " "].includes(event.key) &&
        !readCharacterShortcutsEnabled(window.localStorage, ownerId)) return;

    const rows = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>("[data-task-row]") ?? [],
    );
    const index = rows.indexOf(target);
    if (index === -1) return;

    const task = visibleTasks[index];

    if (event.key === "ArrowDown" || event.key === "j") {
      event.preventDefault();
      focusRow(Math.min(index + 1, rows.length - 1));
      return;
    }
    if (event.key === "ArrowUp" || event.key === "k") {
      event.preventDefault();
      focusRow(Math.max(index - 1, 0));
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      focusRow(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      focusRow(rows.length - 1);
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      if (task && !task.inheritedArchive) toggle(task.id);
      return;
    }
    if (event.key === "Enter") {
      if (task) {
        event.preventDefault();
        router.push(buildTaskDrawerLink(returnTo, task.id), { scroll: false });
      }
      return;
    }
    if (!task || view !== "active") return;

    // Character triage mirrors the drawer: digits set status, `p` opens the
    // one-shot priority sequence. Modifiers and IME are ignored.
    if (
      !shortcutsEnabled ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.nativeEvent.isComposing ||
      event.key.length !== 1
    ) {
      return;
    }

    if (prioritySequenceRef.current !== null) {
      const priority =
        TASK_PRIORITY_KEY_MAP[event.key as keyof typeof TASK_PRIORITY_KEY_MAP];
      window.clearTimeout(prioritySequenceRef.current);
      prioritySequenceRef.current = null;
      if (priority) {
        event.preventDefault();
        setTaskPriority(task, priority);
      }
      return;
    }

    if (event.key.toLowerCase() === TASK_PRIORITY_SEQUENCE) {
      event.preventDefault();
      prioritySequenceRef.current = window.setTimeout(() => {
        prioritySequenceRef.current = null;
      }, SHORTCUT_SEQUENCE_TIMEOUT_MS);
      setMessage("Priority: press 1 low, 2 medium, 3 high or 4 urgent.");
      return;
    }

    const status = TASK_STATUS_KEY_MAP[event.key as keyof typeof TASK_STATUS_KEY_MAP];
    if (status) {
      event.preventDefault();
      setTaskStatus(task, status);
    }
  };

  const openTaskDrawer = useCallback(
    (taskId: string) => {
      router.push(buildTaskDrawerLink(returnTo, taskId), { scroll: false });
    },
    [returnTo, router],
  );

  const toggleGroup = useCallback((groupKey: string) => {
    setCollapsedGroups((current) =>
      current.includes(groupKey)
        ? current.filter((item) => item !== groupKey)
        : [...current, groupKey],
    );
  }, []);

  const submitCancelAndArchive = useCallback(
    (taskId: string, event: FormEvent<HTMLFormElement>) => {
      const action = cancelAndArchiveAction;
      if (!action) return;
      event.preventDefault();
      const form = event.currentTarget;
      const formData = new FormData(form);
      setMessage(null);
      startTransition(async () => {
        hideTask(taskId);
        try {
          await action(formData);
        } catch (error) {
          if (isNextRedirectError(error)) return;
          showTask(taskId);
          setMessage("Could not cancel and archive this task.");
        }
      });
    },
    [cancelAndArchiveAction, hideTask, showTask],
  );

  const anyCompleteTarget = visibleTasks.some(
    (task) =>
      selectedVisibleIds.includes(task.id) &&
      !isTaskCompletedStatus(task.status),
  );

  return (
    <div data-testid="task-list">
      {selectedVisibleIds.length > 0 ? (
        <TaskListBulkBar
          selectedCount={selectedVisibleIds.length}
          allSelected={allSelected}
          anyCompleteTarget={anyCompleteTarget}
          canCancelAndArchive={Boolean(bulkActions.cancelAndArchiveAction)}
          isPending={isPending}
          view={view}
          onToggleSelectAll={() => setSelectedIds(allSelected ? [] : visibleIds)}
          onCompleteSelected={runCompleteSelected}
          onCancelSelected={runCancelSelected}
          onArchiveSelected={runArchiveSelected}
          onClearSelection={() => setSelectedIds([])}
        />
      ) : null}

      {message ? (
        <p
          role="status"
          data-testid="task-list-message"
          className="px-5 py-1.5 text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]"
        >
          {message}
        </p>
      ) : null}

      <div
        className="flex flex-wrap items-center gap-1.5 border-b border-[var(--ega-divider)] px-5 py-2 text-xs"
        role="group"
        aria-label="Filter by Google Calendar sync"
        data-testid="calendar-sync-filter-bar"
      >
        <span className="mr-1 text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]">
          Google Calendar:
        </span>
        {(
          [
            { id: "all", label: `All (${nonHiddenTasks.length})` },
            { id: "synced", label: `Synced (${syncedCount})` },
            { id: "not_synced", label: `Not synced (${notSyncedCount})` },
          ] as const
        ).map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={calendarSyncFilter === option.id}
            onClick={() => setCalendarSyncFilter(option.id)}
            data-testid={`calendar-sync-filter-${option.id}`}
            className={`inline-flex h-6 items-center rounded-[var(--radius-sm)] border px-2 text-[length:var(--text-meta)] font-medium transition-colors ${
              calendarSyncFilter === option.id
                ? "border-[var(--ega-ink)] bg-[var(--ega-ink)] text-[color:var(--ega-on-ink)]"
                : "border-[var(--ega-border)] bg-[var(--ega-surface)] text-[color:var(--ega-text-secondary)] hover:bg-[var(--ega-surface-hover)] hover:text-[color:var(--ega-text)]"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <ul
        ref={listRef}
        aria-label="Tasks"
        aria-keyshortcuts="J K Space"
        className="divide-y divide-[var(--ega-divider)]"
        onKeyDown={handleKeyDown}
      >
        {[...groups].map(([key, group], groupIndex) => {
          const collapsed = collapsedGroups.includes(key);
          const plannedToday = group.tasks.filter(
            (task) => today && task.planned_for_date === today,
          ).length;
          return (
          <Fragment key={key}>
            {group.label ? (
              <TaskListGroupHeader
                label={group.label}
                color={group.color}
                taskCount={group.tasks.length}
                plannedToday={plannedToday}
                collapsed={collapsed}
                introActive={introActive}
                motionDelay={`${Math.min(groupIndex * 24, 180)}ms`}
                onToggle={() => toggleGroup(key)}
              />
            ) : null}
            {collapsed ? null : group.tasks.map((task, taskIndex) => (
              <TaskListRow
                key={task.id}
                task={task}
                view={view}
                returnTo={returnTo}
                today={today}
                groupLabel={group.label}
                commentCount={commentCounts[task.id] ?? 0}
                rowError={taskUpdateTaskId === task.id ? taskUpdateError : null}
                selected={selectedIds.includes(task.id)}
                selectionActive={selectedIds.length > 0}
                sessionOptions={sessionOptions}
                assignedSession={taskSessions[task.id]}
                accountTimeZone={accountTimeZone}
                isPending={isPending}
                introActive={introActive}
                motionDelay={`${Math.min((groupIndex * 3 + taskIndex) * 24, 100)}ms`}
                planTodayAction={planTodayAction}
                timerAction={timerAction}
                cancelAndArchiveAction={cancelAndArchiveAction}
                unarchiveAction={unarchiveAction}
                onToggleComplete={toggleComplete}
                onToggleSelect={toggle}
                onOpenDrawer={openTaskDrawer}
                onSetStatus={setTaskStatus}
                onReschedule={rescheduleRow}
                onArchive={archiveRow}
                onCancelArchiveSubmit={submitCancelAndArchive}
              />
            ))}
          </Fragment>
          );
        })}
      </ul>
    </div>
  );
}

function isNextRedirectError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const digest = "digest" in error ? error.digest : undefined;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT");
}
