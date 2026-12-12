"use client";

import type { CSSProperties } from "react";
import { ChevronDown } from "lucide-react";

type TaskListGroupHeaderProps = {
  label: string;
  color: string | null;
  taskCount: number;
  plannedToday: number;
  collapsed: boolean;
  introActive: boolean;
  motionDelay: string;
  onToggle: () => void;
};

/** Collapsible group heading row (project/area grouping in TaskList). */
export function TaskListGroupHeader({
  label,
  color,
  taskCount,
  plannedToday,
  collapsed,
  introActive,
  motionDelay,
  onToggle,
}: TaskListGroupHeaderProps) {
  return (
    <li
      className={`${introActive ? "motion-rise " : ""}bg-[var(--ega-surface-subtle)]`}
      style={{
        "--motion-delay": motionDelay,
      } as CSSProperties}
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 border-y border-[var(--ega-divider)] px-5 py-2 text-left"
        onClick={onToggle}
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
            backgroundColor: color || "var(--ega-text-tertiary)",
          }}
        />
        <span className="text-sm font-semibold text-[color:var(--ega-text)]">
          {label}
        </span>
        <span className="font-mono text-xs tabular-nums text-[color:var(--ega-text-secondary)]">
          {taskCount} tasks
        </span>
        <span className="text-[color:var(--ega-text-tertiary)]">·</span>
        <span
          className={`font-mono text-xs tabular-nums ${
            plannedToday > 0
              ? "text-[color:var(--ega-accent)]"
              : "text-[color:var(--ega-text-tertiary)]"
          }`}
        >
          {plannedToday} planned today
        </span>
      </button>
    </li>
  );
}
