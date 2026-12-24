"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Search, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isEditableShortcutTarget, readCharacterShortcutsEnabled } from "@/lib/keyboard-shortcuts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  TASK_DUE_FILTER_VALUES,
  type TaskDueFilter,
} from "@/lib/task-list";
import {
  TASK_STATUS_VALUES,
  formatTaskToken,
  type TaskStatus,
} from "@/lib/task-domain";

const DUE_LABELS: Record<TaskDueFilter, string> = {
  all: "Any due date",
  overdue: "Overdue",
  due_today: "Due today",
  due_soon: "Due soon",
  no_due_date: "No due date",
};

type TaskFilterBarProps = {
  view: "active" | "completed" | "archived";
  search: string;
  status: TaskStatus | null;
  project: string | null;
  due: TaskDueFilter;
  projects: Array<{ id: string; name: string }>;
  returnTo: string;
  /** Clear only makes sense when something is actually filtered. */
  hasActiveFilters?: boolean;
  /** Placement only; defaults to a row inside a list card. */
  className?: string;
  /** Preserve the `tasks=active` chip through a form submit. */
  activeTasksOnly?: boolean;
  ownerId?: string | null;
  goal?: string | null;
  task?: string;
  taskMode?: string;
};

export function TaskFilterBar({
  view,
  search,
  status,
  project,
  due,
  projects,
  returnTo,
  hasActiveFilters = false,
  className = "border-b border-[var(--ega-divider)] px-5 py-2.5",
  activeTasksOnly = false,
  ownerId = null,
  goal,
  task,
  taskMode,
}: TaskFilterBarProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const [selectedStatus, setStatus] = useState(status ?? "");
  const [selectedProject, setProject] = useState(project ?? "");
  const [selectedDue, setDue] = useState<string>(due);
  const filterCount = Number(Boolean(status)) + Number(Boolean(project)) + Number(due !== "all");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.defaultPrevented || event.altKey || event.ctrlKey ||
          event.metaKey || isEditableShortcutTarget(event.target) ||
          !readCharacterShortcutsEnabled(window.localStorage, ownerId)) return;
      event.preventDefault();
      formRef.current?.querySelector<HTMLInputElement>('input[name="q"]')?.focus();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ownerId]);

  return (
    <form
      id={formId}
      ref={formRef}
      action="/tasks"
      method="get"
      role="search"
      aria-label="Filter tasks"
      data-testid="task-filter-bar"
      className={`flex items-center gap-2 ${className}`}
    >
      <input type="hidden" name="tab" value={view} />
      <input type="hidden" name="status" value={selectedStatus} />
      <input type="hidden" name="project" value={selectedProject} />
      <input type="hidden" name="due" value={selectedDue} />
      {goal ? <input type="hidden" name="goal" value={goal} /> : null}
      {task ? <input type="hidden" name="task" value={task} /> : null}
      {taskMode ? <input type="hidden" name="taskMode" value={taskMode} /> : null}
      {activeTasksOnly ? <input type="hidden" name="tasks" value="active" /> : null}

      <label className="flex min-w-0 flex-1 items-center">
        <span className="sr-only">Search tasks</span>
        <span className="relative flex min-w-0 flex-1 items-center">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[color:var(--ega-text-tertiary)]"
            aria-hidden="true"
          />
          <Input
            aria-keyshortcuts="/"
            name="q"
            defaultValue={search}
            placeholder="Search tasks"
            autoComplete="off"
            className="h-9 w-full rounded-full border-[var(--ega-border)] pl-8 text-[length:var(--text-meta-lg)]"
            data-testid="task-filter-search"
          />
        </span>
      </label>

      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" size="sm" variant="secondary" className="h-9 shrink-0 rounded-full px-3">
            Filter {filterCount ? <Badge tone="muted">{filterCount}</Badge> : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent role="dialog" aria-label="Task filters" className="grid gap-3 p-3">
          <label className="grid gap-1">
            Status
            <select value={selectedStatus} onChange={(event) => setStatus(event.target.value)}
              className="input-instrument h-8 px-2" data-testid="task-filter-status">
              <option value="">Any status</option>
              {TASK_STATUS_VALUES.map((value) => (
                <option key={value} value={value}>{formatTaskToken(value)}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            Project
            <select value={selectedProject} onChange={(event) => setProject(event.target.value)}
              className="input-instrument h-8 px-2" data-testid="task-filter-project">
              <option value="">Any project</option>
              {projects.map((option) => (
                <option key={option.id} value={option.id}>{option.name}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            Due
            <select value={selectedDue} onChange={(event) => setDue(event.target.value)}
              className="input-instrument h-8 px-2" data-testid="task-filter-due">
              {TASK_DUE_FILTER_VALUES.map((value) => (
                <option key={value} value={value}>{DUE_LABELS[value]}</option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" form={formId} variant="secondary" size="sm">Apply</Button>
            {hasActiveFilters ? (
              <Link href={returnTo} className="inline-flex items-center gap-1 text-sm underline"
                data-testid="task-filter-clear">
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Clear filters
              </Link>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>
    </form>
  );
}
