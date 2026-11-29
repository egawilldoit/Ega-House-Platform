"use client";

import { useEffect, useId } from "react";

import type { TaskAutoSaveController } from "./use-task-autosave";

type TaskDrawerDetailFormProps = {
  /** Shared drawer auto-save controller; one status indicator owns the UI. */
  autoSave: TaskAutoSaveController;
  /** Called while a title or description draft differs from the saved row. */
  onDirtyChange?: (dirty: boolean) => void;
};

function normalize(value: string | null | undefined) {
  return (value ?? "").trim();
}

/**
 * Title and description editors for the task drawer.
 *
 * Both write through the drawer's optimistic auto-save: the description is
 * committed on blur so a half-written note is never written mid-sentence, and
 * the title debounces briefly and also commits on blur or Enter. There is no
 * per-field save button; one drawer-level indicator reports the write state.
 */
export function TaskDrawerDetailForm({
  autoSave,
  onDirtyChange,
}: TaskDrawerDetailFormProps) {
  const titleId = useId();
  const descriptionId = useId();

  const title = autoSave.values.title;
  const description = autoSave.values.description;
  const titleIsEmpty = normalize(title) === "";

  useEffect(() => {
    onDirtyChange?.(autoSave.hasUnsavedDrafts);
  }, [autoSave.hasUnsavedDrafts, onDirtyChange]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <label
          htmlFor={titleId}
          className="text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]"
        >
          Title
        </label>
        <input
          id={titleId}
          value={title}
          onChange={(event) => autoSave.setValue("title", event.target.value)}
          onBlur={() => autoSave.flush("title")}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              autoSave.flush("title");
            }
            if (event.key === "Escape") {
              autoSave.reset("title");
            }
          }}
          aria-invalid={titleIsEmpty}
          aria-describedby={titleIsEmpty ? `${titleId}-hint` : undefined}
          maxLength={256}
          className="input-instrument min-h-9 w-full px-2 py-1 text-sm"
        />
        {titleIsEmpty ? (
          <p
            id={`${titleId}-hint`}
            className="text-[length:var(--text-meta)] text-[color:var(--status-overdue)]"
          >
            A title is required.
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <label
          htmlFor={descriptionId}
          className="text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]"
        >
          Description
        </label>
        <textarea
          id={descriptionId}
          value={description}
          onChange={(event) => autoSave.setValue("description", event.target.value)}
          onBlur={() => autoSave.flush("description")}
          onKeyDown={(event) => {
            if (event.key === "Escape") autoSave.reset("description");
          }}
          rows={6}
          placeholder="Add context, links or acceptance notes. Plain text only."
          className="input-instrument min-h-32 w-full resize-y px-2 py-2 text-sm normal-case tracking-normal"
        />
        <p className="text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]">
          Description saves when you leave the field.
        </p>
      </div>
    </div>
  );
}
