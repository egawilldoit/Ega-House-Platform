"use client";

import { TaskSessionSelector, type TaskSessionOption } from "@/components/tasks/task-session-selector";

import {
  Fragment,
  useCallback,
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  Ban,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronDown,
  MessageSquare,
  Play,
  RotateCcw,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { OverflowTitle } from "@/components/ui/overflow-title";
import { PriorityIcon } from "@/components/ui/priority-icon";
import { PropertyPill } from "@/components/ui/property-pill";
import type { MenuListItem } from "@/components/ui/menu-list";
import { StatusBadge } from "@/components/ui/status-badge";
import { StatusIcon, taskStatusLabel } from "@/components/ui/status-icon";
import { TaskDueDateLabel } from "@/components/tasks/task-due-date-label";
import { useUndoToast } from "@/components/ui/use-undo-toast";
import { formatTaskScheduleSummary } from "@/lib/calendar-schedule-draft";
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
import {
  TASK_QUICK_RESCHEDULE_OPTIONS,
  isTaskQuickReschedulePreset,
  type TaskQuickReschedulePreset,
} from "@/lib/task-quick-reschedule";
import type { BulkTaskResult } from "@/lib/services/task-bulk-service";
import type { NormalizedTaskRow } from "@/lib/services/task-read-service";
import {
  TASK_PRIORITY_VALUES,
  formatTaskToken,
  isTaskCanceledStatus,
  isTaskCompletedStatus,
  isTaskStatus,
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

function isPriority(value: string): value is TaskPriority {
  return (TASK_PRIORITY_VALUES as readonly string[]).includes(value);
}

function summarize(result: BulkTaskResult) {
  const failed = result.results.filter((entry) => entry.outcome !== "applied").length;
  const base =
    result.applied === 1 ? "1 task updated." : `${result.applied} tasks updated.`;
  return failed > 0 ? `${base} ${failed} could not be updated.` : base;
}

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
  for (const task of tasks) {
    if (hiddenTaskIds.includes(task.id)) continue;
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
      hideTask(task.id);
      startTransition(async () => {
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
      setTaskField(task, "status", status);
    },
    [setTaskField],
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

  const anyCompleteTarget = visibleTasks.some(
    (task) =>
      selectedVisibleIds.includes(task.id) &&
      !isTaskCompletedStatus(task.status),
  );

  return (
    <div data-testid="task-list">
      {selectedVisibleIds.length > 0 ? (
        <div
          role="region"
          aria-label="Bulk task actions"
          className="flex flex-wrap items-center gap-2 border-b border-[var(--ega-divider)] bg-[var(--ega-surface-subtle)] px-5 py-2"
        >
          <button
            type="button"
            onClick={() => setSelectedIds(allSelected ? [] : visibleIds)}
            className="text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)] underline-offset-2 hover:underline"
          >
            {allSelected ? "Clear selection" : "Select all"}
          </button>
          <span
            role="status"
            className="text-[length:var(--text-meta)] font-medium text-[color:var(--ega-text)]"
          >
            {selectedVisibleIds.length} selected
          </span>

          {view === "active" ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isPending || !anyCompleteTarget}
              onClick={runCompleteSelected}
              className="h-7 px-2 text-xs"
            >
              <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Complete
            </Button>
          ) : null}

          {view === "active" && bulkActions.cancelAndArchiveAction ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={isPending}
              onClick={runCancelSelected}
              className="h-7 px-2 text-xs"
            >
              <Ban className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Cancel &amp; archive
            </Button>
          ) : null}

          <Button
            type="button"
            variant={view === "archived" ? "secondary" : "danger"}
            size="sm"
            disabled={isPending}
            onClick={runArchiveSelected}
            className="h-7 px-2 text-xs"
          >
            {view === "archived" ? (
              <ArchiveRestore className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Archive className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            )}
            {view === "archived" ? "Restore" : "Archive"}
          </Button>

          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)] underline-offset-2 hover:underline"
          >
            Clear
          </button>

        </div>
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
              <li
                className={`${introActive ? "motion-rise " : ""}bg-[var(--ega-surface-subtle)]`}
                style={{
                  "--motion-delay": `${Math.min(groupIndex * 24, 180)}ms`,
                } as CSSProperties}
              >
                <button
                  type="button"
                  aria-expanded={!collapsed}
                  className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 border-y border-[var(--ega-divider)] px-5 py-2 text-left"
                  onClick={() =>
                    setCollapsedGroups((current) =>
                      current.includes(key)
                        ? current.filter((item) => item !== key)
                        : [...current, key],
                    )
                  }
                >
                  <ChevronDown
                    aria-hidden="true"
                    className={`h-3.5 w-3.5 shrink-0 text-[color:var(--ega-text-tertiary)] transition-transform duration-[var(--duration-fast)] ${
                      collapsed ? "" : "rotate-180"
                    }`}
                  />
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{
                      backgroundColor: group.color || "var(--ega-text-tertiary)",
                    }}
                  />
                  <span className="text-sm font-semibold text-[color:var(--ega-text)]">
                    {group.label}
                  </span>
                  <span className="font-mono text-xs tabular-nums text-[color:var(--ega-text-secondary)]">
                    {group.tasks.length} tasks
                  </span>
                  <span className="text-[color:var(--ega-text-tertiary)]">·</span>
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      plannedToday > 0
                        ? "text-[color:var(--pi-cobalt)]"
                        : "text-[color:var(--ega-text-tertiary)]"
                    }`}
                  >
                    {plannedToday} planned today
                  </span>
                </button>
              </li>
            ) : null}
            {collapsed ? null : group.tasks.map((task, taskIndex) => {
          const completed = isTaskCompletedStatus(task.status);
          const selected = selectedIds.includes(task.id);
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
          const showProjectBadge = group.label !== projectName;
          const canceled = isTaskCanceledStatus(task.status);
          const commentCount = commentCounts[task.id] ?? 0;
          const rowError =
            taskUpdateTaskId === task.id ? taskUpdateError : null;
          const scheduleSummary = formatTaskScheduleSummary(
            task.scheduled_start_at,
            task.scheduled_end_at,
            task.planned_for_date,
            new Date(),
            accountTimeZone,
          );
          const calendarSyncOptedIn = Boolean(
            scheduleSummary && task.calendar_sync_enabled && !completed,
          );

          return (
            <li
              key={task.id}
              id={`task-${task.id}`}
              data-task-row
              data-row-done={completed || undefined}
              data-selected={selected || undefined}
              tabIndex={0}
              style={{
                "--motion-delay": `${Math.min((groupIndex * 3 + taskIndex) * 24, 100)}ms`,
              } as CSSProperties}
              className={`group ${introActive ? "motion-rise " : ""}flex scroll-mt-24 flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-2.5 transition-colors duration-[120ms] focus:outline-2 focus:outline-offset-[-2px] focus:outline-[var(--ega-focus-outline)] hover:bg-[var(--ega-surface-hover)] max-[761px]:items-start`}
              onClick={(event) => {
                if (event.defaultPrevented || event.button !== 0) return;
                const target = event.target as HTMLElement;
                if (
                  target.closest(
                    "input,button,a,label,select,textarea,summary",
                  )
                ) {
                  return;
                }
                router.push(drawerHref, { scroll: false });
              }}
            >
              {view === "active" ? (
                <label className="relative inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center">
                  <input
                    type="checkbox"
                    checked={completed}
                    disabled={isPending}
                    onChange={() => toggleComplete(task)}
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
                    className={`pointer-events-none inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border transition-colors duration-[var(--duration-fast)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--pi-cobalt)] ${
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
                  onChange={() => toggle(task.id)}
                  aria-label={`Select ${task.title}`}
                  className={`h-4 w-4 shrink-0 transition-opacity duration-[var(--duration-fast)] focus-visible:opacity-100 ${
                    selected || selectedIds.length > 0
                      ? "opacity-100"
                      : "opacity-25 group-hover:opacity-100"
                  }`}
                />
              )}

              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Link
                    href={drawerHref}
                    scroll={false}
                    className={`min-w-0 truncate text-sm font-medium hover:underline ${
                      completed
                        ? "text-[color:var(--ega-text-tertiary)] line-through"
                        : "text-[color:var(--ega-text)]"
                    }`}
                    aria-label={`Open ${task.title} details`}
                    data-testid={`task-title-open-${task.id}`}
                  >
                    <OverflowTitle title={task.title} className="block truncate">
                      {task.title}
                    </OverflowTitle>
                  </Link>
                  {showProjectBadge ? <Badge tone="muted">{projectName}</Badge> : null}
                  {taskSessions[task.id] ? <Badge tone="muted">Today · {taskSessions[task.id].title}</Badge>
                    : today && task.planned_for_date === today ? <Badge tone="muted">Today</Badge> : null}
                  {task.status === "in_progress" ? (
                    <span className="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-[var(--radius-xs)] border border-[color:var(--pi-cobalt)] bg-[var(--ega-surface)] px-2 text-[length:var(--text-meta)] font-medium leading-none text-[color:var(--pi-cobalt)]">
                      <span className="live-dot !mr-0 !bg-[var(--pi-cobalt)]" aria-hidden="true" />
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
                <TaskSessionSelector taskId={task.id} options={sessionOptions} assigned={taskSessions[task.id]} />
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
                      rescheduleRow(task, item.id);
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
                  onSelect={(item) => setTaskStatus(task, item.id)}
                  displayValue={<StatusIcon status={statusValue} decorative />}
                  triggerLabel={`Change status for ${task.title} (${taskStatusLabel(statusValue)})`}
                  disabled={isPending}
                  className="h-6 px-1"
                />

                {view === "active" && !completed && !inherited && cancelAndArchiveAction ? (
                  <form
                    action={cancelAndArchiveAction}
                    className="shrink-0"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = event.currentTarget;
                      const formData = new FormData(form);
                      setMessage(null);
                      startTransition(async () => {
                        hideTask(task.id);
                        try {
                          await cancelAndArchiveAction(formData);
                        } catch (error) {
                          if (isNextRedirectError(error)) return;
                          showTask(task.id);
                          setMessage("Could not cancel and archive this task.");
                        }
                      });
                    }}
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
                    onClick={() => archiveRow(task)}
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
                  onClick={() => toggleComplete(task)}>Reopen</Button>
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

            </li>
          );
            })}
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
