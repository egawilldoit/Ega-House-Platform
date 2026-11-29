"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { Badge } from "@/components/ui/badge";
import { Kbd } from "@/components/ui/kbd";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { isEditableShortcutTarget } from "@/lib/keyboard-shortcuts";
import { formatDisplayDuration } from "@/lib/presentation-format";
import { cn } from "@/lib/utils";

import {
  TIMER_TASK_GROUP_LABELS,
  filterTimerTaskOptions,
  type TimerTaskGroup,
  type TimerTaskSelectionOption,
} from "../task-selection";

type TaskComboboxProps = {
  /** Options in default order: recently tracked → in progress → all open. */
  options: readonly TimerTaskSelectionOption[];
  /** Copy shown when there is no eligible task. */
  emptyStateCopy: string;
  /** Extra open sessions block starting a new timer. */
  hasSessionConflict: boolean;
};

type OptionGroup = {
  key: TimerTaskGroup | "results";
  label: string | null;
  options: TimerTaskSelectionOption[];
};

function groupDefaultOptions(options: readonly TimerTaskSelectionOption[]): OptionGroup[] {
  const groups: OptionGroup[] = [];
  for (const option of options) {
    const current = groups.at(-1);
    if (current && current.key === option.group) {
      current.options.push(option);
      continue;
    }
    groups.push({
      key: option.group,
      label: TIMER_TASK_GROUP_LABELS[option.group],
      options: [option],
    });
  }
  return groups;
}

/**
 * Is this key event outside every place that owns single-key input? The shared
 * `isEditableShortcutTarget` covers inputs, textareas and contenteditable; a
 * native `<select>` and open menus/dialogs must also keep their keys.
 */
function shouldIgnorePickerShortcut(target: EventTarget | null) {
  if (isEditableShortcutTarget(target)) return true;
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;

  return Boolean(
    target.closest(
      "select, [role='combobox'], [role='listbox'], [role='menu'], [role='dialog'], [contenteditable='true']",
    ),
  );
}

/**
 * Keyboard-first fuzzy task picker for the idle timer hero.
 *
 * This is a real combobox, not a `MenuList` listbox: focus stays in the text
 * input, typing filters by task title and project name, and the active option
 * is announced through `aria-activedescendant` while `aria-controls` names the
 * listbox. Enter starts the highlighted task through the surrounding server
 * action form; the visible submit button remains a second path to the same
 * action.
 */
export function TaskCombobox({ options, emptyStateCopy, hasSessionConflict }: TaskComboboxProps) {
  const inputId = useId();
  const listId = `${inputId}-listbox`;
  const inputRef = useRef<HTMLInputElement>(null);
  const hiddenTaskRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const optionId = (taskId: string) => `${listId}-option-${taskId}`;

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(options[0]?.id ?? null);

  const noTasks = options.length === 0;
  const filteredOptions = filterTimerTaskOptions(options, query);
  const activeOption =
    filteredOptions.find((option) => option.id === activeId) ?? filteredOptions[0] ?? null;
  const activeOptionId = activeOption?.id ?? null;
  const startDisabled = noTasks || hasSessionConflict || !activeOption;
  const groups: OptionGroup[] =
    query.trim().length > 0
      ? [{ key: "results", label: null, options: filteredOptions }]
      : groupDefaultOptions(filteredOptions);

  // Keep the submitted value equal to the highlighted option. The effect path
  // covers pointer selection and typing; `startTask` also writes the id before
  // submitting so a click never races React's state update.
  useEffect(() => {
    if (hiddenTaskRef.current) {
      hiddenTaskRef.current.value = activeOptionId ?? "";
    }
  }, [activeOptionId]);

  useEffect(() => {
    if (!open || !activeOptionId) return;
    const targetId = `${listId}-option-${activeOptionId}`;
    const target = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [],
    ).find((element) => element.id === targetId);
    target?.scrollIntoView?.({ block: "nearest" });
  }, [activeOptionId, listId, open]);

  // `/` and `F` focus the picker from anywhere on /timer. They never fire while
  // typing, inside a widget that owns keys, with a command modifier, or during
  // IME composition.
  useEffect(() => {
    const handleShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const isSearchKey = event.key === "/";
      const isFindTaskKey = !event.shiftKey && event.key.toLowerCase() === "f";
      if (!isSearchKey && !isFindTaskKey) return;
      if (noTasks || shouldIgnorePickerShortcut(event.target)) return;

      event.preventDefault();
      setOpen(true);
      inputRef.current?.focus();
    };

    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, [noTasks]);

  // Radix-free dismissal: keep it to the two behaviours a combobox needs here
  // (outside pointer press and Escape) instead of adding a popover portal whose
  // content would unmount and break `aria-controls`.
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  const startTask = (taskId: string) => {
    const form = inputRef.current?.form;
    if (!form || startDisabled) return;
    if (hiddenTaskRef.current) hiddenTaskRef.current.value = taskId;
    form.requestSubmit();
  };

  function renderOption(option: TimerTaskSelectionOption) {
    const isActive = activeOptionId === option.id;
    return (
      <div
        key={option.id}
        id={optionId(option.id)}
        role="option"
        aria-selected={isActive}
        onMouseDown={(event) => event.preventDefault()}
        onMouseEnter={() => setActiveId(option.id)}
        onClick={() => {
          setActiveId(option.id);
          if (!startDisabled) startTask(option.id);
        }}
        className={cn(
          "flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1.5",
          isActive && "bg-[var(--ega-surface-hover)]",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{option.title}</span>
        {option.projectName ? (
          <Badge tone="muted" className="shrink-0">
            {option.projectName}
          </Badge>
        ) : null}
        <span className="shrink-0 tabular-nums text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]">
          {formatDisplayDuration(option.trackedSeconds)}
        </span>
      </div>
    );
  }

  const moveActive = (step: 1 | -1) => {
    if (filteredOptions.length === 0) return;
    const currentIndex = activeOption
      ? filteredOptions.findIndex((option) => option.id === activeOption.id)
      : -1;
    const nextIndex =
      currentIndex === -1
        ? step > 0
          ? 0
          : filteredOptions.length - 1
        : (currentIndex + step + filteredOptions.length) % filteredOptions.length;
    setActiveId(filteredOptions[nextIndex].id);
    setOpen(true);
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      if (!open || filteredOptions.length === 0) return;
      event.preventDefault();
      setActiveId(
        (event.key === "Home" ? filteredOptions[0] : filteredOptions.at(-1))?.id ?? null,
      );
      return;
    }
    if (event.key === "Escape") {
      if (!open) return;
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    if (event.key === "Enter") {
      // Enter always belongs to the picker while it has focus: never let the
      // browser implicitly submit an empty task id.
      event.preventDefault();
      if (activeOption && !startDisabled) startTask(activeOption.id);
    }
  };

  return (
    <div ref={rootRef} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <label htmlFor={inputId} className="form-label">
          Task
        </label>
        <span className="flex items-center gap-1 text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]">
          <span>Press</span>
          <Kbd>/</Kbd>
          <span>or</span>
          <Kbd>F</Kbd>
          <span>to search</span>
        </span>
      </div>

      <div className="relative">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          disabled={noTasks}
          value={query}
          placeholder={noTasks ? emptyStateCopy : "Search tasks or projects…"}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && activeOptionId ? optionId(activeOptionId) : undefined}
          aria-keyshortcuts="f /"
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            if (!noTasks) setOpen(true);
          }}
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (next instanceof Node && rootRef.current?.contains(next)) return;
            setOpen(false);
          }}
          onKeyDown={handleInputKeyDown}
          className="input-instrument h-8 w-full px-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-50"
        />

        <input
          ref={hiddenTaskRef}
          type="hidden"
          name="taskId"
          defaultValue={activeOptionId ?? ""}
        />

        <div
          id={listId}
          role="listbox"
          aria-label="Task suggestions"
          hidden={!open}
          className={cn(
            "absolute left-0 right-0 top-full z-30 mt-1 max-h-[min(18rem,50vh)] overflow-y-auto",
            "rounded-[var(--radius-md)] border border-[var(--ega-border)] bg-[var(--ega-surface-elevated)] p-1",
            "text-sm text-[color:var(--ega-text)] shadow-[var(--ega-shadow-md)]",
          )}
        >
          {filteredOptions.length === 0 ? (
            <p className="px-2 py-3 text-xs text-[color:var(--ega-text-tertiary)]">
              {query.trim() ? `No tasks match “${query.trim()}”.` : emptyStateCopy}
            </p>
          ) : (
            groups.map((group) =>
              group.label ? (
                <div
                  key={group.key}
                  role="group"
                  aria-labelledby={`${listId}-group-${group.key}`}
                >
                  <p
                    id={`${listId}-group-${group.key}`}
                    className="glass-label px-2 pb-1 pt-2"
                  >
                    {group.label}
                  </p>
                  {group.options.map(renderOption)}
                </div>
              ) : (
                group.options.map(renderOption)
              ),
            )
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <PendingSubmitButton type="submit" disabled={startDisabled} pendingLabel="Starting…">
          Start session
        </PendingSubmitButton>
      </div>
    </div>
  );
}
