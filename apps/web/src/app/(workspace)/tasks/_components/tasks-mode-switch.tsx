"use client";

import Link from "next/link";
import { motion } from "motion/react";

import { formatDisplayCount } from "@/lib/presentation-format";

type TasksModeSwitchProps = {
  /** Backlog is the Inbox/idea workspace; everything else is execution. */
  backlogActive: boolean;
  tasksHref: string;
  backlogHref: string;
  tasksCount: number;
  backlogCount: number;
  className?: string;
  /** Optimistic local mode update; native modified clicks are left untouched. */
  onModeChange?: (mode: TasksModeKey, href: string) => void;
};

export type TasksModeKey = "tasks" | "backlog";

const MODE_PILL_TRANSITION = {
  type: "spring",
  stiffness: 500,
  damping: 36,
} as const;

/**
 * ChatGPT-style Tasks/Backlog switch.
 *
 * Both segments are ordinary links, so the URL stays the only authority and
 * Back/Forward keep working. The active pill is a shared-layout element: motion
 * slides it between the two segments instead of cross-fading two backgrounds.
 */
export function TasksModeSwitch({
  backlogActive,
  tasksHref,
  backlogHref,
  tasksCount,
  backlogCount,
  className,
  onModeChange,
}: TasksModeSwitchProps) {
  const modes = [
    {
      key: "tasks" as const,
      label: "Tasks",
      href: tasksHref,
      count: tasksCount,
      active: !backlogActive,
    },
    {
      key: "backlog" as const,
      label: "Backlog",
      href: backlogHref,
      count: backlogCount,
      active: backlogActive,
    },
  ] as const;

  return (
    <div
      role="group"
      aria-label="Task mode"
      className={`relative inline-flex items-center gap-1 rounded-full border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] p-1.5 ${className ?? ""}`}
      data-testid="tasks-mode-switch"
    >
      {modes.map((mode) => (
        <Link
          key={mode.key}
          href={mode.href}
          prefetch={true}
          scroll={false}
          aria-current={mode.active ? "page" : undefined}
          onClick={(event) => {
            if (
              !onModeChange ||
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
            onModeChange(mode.key, mode.href);
          }}
          className={`relative inline-flex h-10 min-w-[128px] items-center justify-center gap-2 rounded-full px-5 text-[15px] transition-colors duration-[var(--duration-fast)] ${
            mode.active
              ? "font-semibold text-[color:var(--ega-on-ink)]"
              : "font-medium text-[color:var(--ega-text-secondary)] hover:text-[color:var(--ega-text)]"
          }`}
        >
          {mode.active ? (
            <motion.span
              aria-hidden="true"
              layoutId="tasks-mode-pill"
              transition={MODE_PILL_TRANSITION}
              className="pointer-events-none absolute inset-0 rounded-full bg-[var(--ega-ink)] will-change-transform"
            />
          ) : null}
          <span className="relative">{mode.label}</span>{" "}
          <span className="relative font-mono text-xs tabular-nums opacity-75">
            {formatDisplayCount(mode.count)}
          </span>
        </Link>
      ))}
    </div>
  );
}
