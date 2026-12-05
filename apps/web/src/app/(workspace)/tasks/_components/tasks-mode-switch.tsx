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
};

const MODE_PILL_TRANSITION = {
  type: "spring",
  stiffness: 520,
  damping: 38,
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
}: TasksModeSwitchProps) {
  const modes = [
    {
      key: "tasks",
      label: "Tasks",
      href: tasksHref,
      count: tasksCount,
      active: !backlogActive,
    },
    {
      key: "backlog",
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
      className="relative inline-flex items-center rounded-full border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] p-1"
      data-testid="tasks-mode-switch"
    >
      {modes.map((mode) => (
        <Link
          key={mode.key}
          href={mode.href}
          aria-current={mode.active ? "page" : undefined}
          className={`relative inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-sm transition-colors duration-[var(--duration-fast)] ${
            mode.active
              ? "font-semibold text-[color:var(--ega-text)]"
              : "font-medium text-[color:var(--ega-text-secondary)] hover:text-[color:var(--ega-text)]"
          }`}
        >
          {mode.active ? (
            <motion.span
              aria-hidden="true"
              layoutId="tasks-mode-pill"
              transition={MODE_PILL_TRANSITION}
              className="pointer-events-none absolute inset-0 rounded-full border border-[var(--ega-border)] bg-[var(--ega-surface-elevated)] shadow-[var(--ega-shadow-sm)]"
            />
          ) : null}
          <span className="relative">{mode.label}</span>{" "}
          <span
            className={`relative font-mono text-[length:var(--text-meta)] tabular-nums ${
              mode.active
                ? "text-[color:var(--ega-text-secondary)]"
                : "text-[color:var(--ega-text-tertiary)]"
            }`}
          >
            {formatDisplayCount(mode.count)}
          </span>
        </Link>
      ))}
    </div>
  );
}
