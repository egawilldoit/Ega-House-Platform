"use client";

import { useEffect } from "react";
import { Plus } from "lucide-react";

import { isEditableShortcutTarget, readCharacterShortcutsEnabled } from "@/lib/keyboard-shortcuts";
import { cn } from "@/lib/utils";
import { QUICK_TASK_EVENT } from "@/lib/workspace-events";

type TasksNewTaskButtonProps = {
  label?: string;
  className?: string;
  testId?: string;
  shortcutOwnerId?: string;
  /** Icon-only rendering for dense toolbars; the label becomes the aria-label. */
  compact?: boolean;
};

/**
 * Tasks surface "New task" trigger.
 *
 * Dispatches the canonical `QUICK_TASK_EVENT` so the shell's single
 * `QuickTaskSheet` opens; this component never mounts a second task form.
 */
export function TasksNewTaskButton({
  label = "New task",
  className,
  testId,
  shortcutOwnerId,
  compact = false,
}: TasksNewTaskButtonProps) {
  useEffect(() => {
    if (!shortcutOwnerId) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "n" || event.defaultPrevented || event.repeat ||
          event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
          isEditableShortcutTarget(event.target) ||
          document.querySelector('[role="dialog"], [role="menu"]') ||
          !readCharacterShortcutsEnabled(window.localStorage, shortcutOwnerId ?? null)) return;
      event.preventDefault();
      window.dispatchEvent(new CustomEvent(QUICK_TASK_EVENT));
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shortcutOwnerId]);

  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-keyshortcuts={shortcutOwnerId ? "N" : undefined}
      aria-label={compact ? label : undefined}
      data-testid={testId}
      className={cn(
        "btn-instrument h-8 shrink-0 items-center gap-1.5",
        compact ? "flex w-8 justify-center px-0" : "flex px-3 text-sm",
        className,
      )}
      onClick={() => window.dispatchEvent(new CustomEvent(QUICK_TASK_EVENT))}
    >
      <Plus className="h-4 w-4" aria-hidden="true" />
      {compact ? null : label}
    </button>
  );
}
