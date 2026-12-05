"use client";

import { Archive, ArchiveRestore, Ban, Check } from "lucide-react";
import { Button } from "@/components/ui/button";

type TaskListBulkBarProps = {
  selectedCount: number;
  allSelected: boolean;
  anyCompleteTarget: boolean;
  canCancelAndArchive: boolean;
  isPending: boolean;
  view: "active" | "completed" | "archived";
  onToggleSelectAll: () => void;
  onCompleteSelected: () => void;
  onCancelSelected: () => void;
  onArchiveSelected: () => void;
  onClearSelection: () => void;
};

/** Bulk-selection toolbar rendered above the task list when rows are selected. */
export function TaskListBulkBar({
  selectedCount,
  allSelected,
  anyCompleteTarget,
  canCancelAndArchive,
  isPending,
  view,
  onToggleSelectAll,
  onCompleteSelected,
  onCancelSelected,
  onArchiveSelected,
  onClearSelection,
}: TaskListBulkBarProps) {
  return (
  <div
    role="region"
    aria-label="Bulk task actions"
    className="flex flex-wrap items-center gap-2 border-b border-[var(--ega-divider)] bg-[var(--ega-surface-subtle)] px-5 py-2"
  >
    <button
      type="button"
      onClick={onToggleSelectAll}
      className="text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)] underline-offset-2 hover:underline"
    >
      {allSelected ? "Clear selection" : "Select all"}
    </button>
    <span
      role="status"
      className="text-[length:var(--text-meta)] font-medium text-[color:var(--ega-text)]"
    >
      {selectedCount} selected
    </span>

    {view === "active" ? (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={isPending || !anyCompleteTarget}
        onClick={onCompleteSelected}
        className="h-7 px-2 text-xs"
      >
        <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
        Complete
      </Button>
    ) : null}

    {view === "active" && canCancelAndArchive ? (
      <Button
        type="button"
        variant="danger"
        size="sm"
        disabled={isPending}
        onClick={onCancelSelected}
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
      onClick={onArchiveSelected}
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
      onClick={onClearSelection}
      className="text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)] underline-offset-2 hover:underline"
    >
      Clear
    </button>

  </div>
  );
}
