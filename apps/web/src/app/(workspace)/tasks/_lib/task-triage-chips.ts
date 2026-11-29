import {
  buildTaskListUrl,
  type TaskDueFilter,
  type TaskListUrlFilters,
  type TaskViewFilter,
} from "@/lib/task-list";
import type { TaskStatus } from "@/lib/task-domain";

export type TaskTriageChip = {
  key: "active" | "in_progress" | "overdue" | "today" | "blocked";
  label: string;
  count: number;
  /** Same-URL toggle: clicking an active chip removes its filter. */
  href: string;
  active: boolean;
};

export type TaskTriageCounts = {
  active: number;
  inProgress: number;
  overdue: number;
  dueToday: number;
  blocked: number;
};

function withoutField(
  filters: readonly TaskViewFilter[],
  field: TaskViewFilter["field"],
): TaskViewFilter[] {
  return filters.filter((filter) => filter.field !== field);
}

function withFilter(
  filters: readonly TaskViewFilter[],
  filter: TaskViewFilter,
): TaskViewFilter[] {
  return [...withoutField(filters, filter.field), filter];
}

/**
 * Triage chips for the Tasks workbench.
 *
 * Every chip is a link over the canonical URL view: it never owns client-side
 * filter state, and the href preserves search, project, sort, group and layout
 * while replacing only the dimension it controls. Clicking an already-active
 * chip removes that dimension so the list returns to the broader scope.
 */
export function buildTaskTriageChips(input: {
  basePath: string;
  filters: TaskListUrlFilters;
  activeStatus: TaskStatus | null;
  activeDueFilter: TaskDueFilter;
  counts: TaskTriageCounts;
}): TaskTriageChip[] {
  const current = input.filters.filters ?? [];
  const hrefFor = (nextFilters: readonly TaskViewFilter[], activeTasks: boolean) =>
    buildTaskListUrl(input.basePath, {
      ...input.filters,
      filters: nextFilters,
      activeTasks,
    });
  const activeTasksOnly = Boolean(input.filters.activeTasks);

  const statusChip = (
    key: "in_progress" | "blocked",
    label: string,
    status: TaskStatus,
    count: number,
  ): TaskTriageChip => {
    const active = input.activeStatus === status;
    return {
      key,
      label,
      count,
      active,
      href: hrefFor(
        active
          ? withoutField(current, "status")
          : withFilter(current, { field: "status", operator: "is", values: [status] }),
        activeTasksOnly,
      ),
    };
  };

  const dueChip = (
    key: "overdue" | "today",
    label: string,
    due: TaskDueFilter,
    bucket: string,
    count: number,
  ): TaskTriageChip => {
    const active = input.activeDueFilter === due;
    return {
      key,
      label,
      count,
      active,
      href: hrefFor(
        active
          ? withoutField(current, "due_bucket")
          : withFilter(current, {
              field: "due_bucket",
              operator: "is",
              values: [bucket],
            }),
        activeTasksOnly,
      ),
    };
  };

  return [
    {
      key: "active",
      label: "Active",
      count: input.counts.active,
      active: activeTasksOnly,
      // `tasks=active` is the existing "Active tasks only" URL filter.
      href: hrefFor(current, !activeTasksOnly),
    },
    statusChip("in_progress", "In progress", "in_progress", input.counts.inProgress),
    dueChip("overdue", "Overdue", "overdue", "overdue", input.counts.overdue),
    dueChip("today", "Today", "due_today", "today", input.counts.dueToday),
    statusChip("blocked", "Blocked", "blocked", input.counts.blocked),
  ];
}
