"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  EMPTY_TASK_FIELD_DRAFT_STATE,
  type TaskFieldDraftAction,
} from "@/lib/task-field-draft";

/** Typing pause that coalesces a draft before it is written. */
export const TASK_AUTO_SAVE_DEBOUNCE_MS = 700;

export const TASK_AUTO_SAVE_FIELDS = [
  "title",
  "description",
  "status",
  "priority",
  "startDate",
  "dueDate",
  "estimateMinutes",
  "blockedReason",
] as const;

export type TaskAutoSaveField = (typeof TASK_AUTO_SAVE_FIELDS)[number];
export type TaskAutoSaveValues = Record<TaskAutoSaveField, string>;

/**
 * Picker and date controls commit immediately: there is no partial value to
 * wait for, and the user expects the change to stick when the control closes.
 */
const IMMEDIATE_FIELDS = new Set<TaskAutoSaveField>([
  "status",
  "priority",
  "startDate",
  "dueDate",
]);

/**
 * Long text is written on blur only. A debounce would still save a paused
 * sentence mid-thought, which is exactly what "on blur" is meant to avoid.
 */
const BLUR_ONLY_FIELDS = new Set<TaskAutoSaveField>(["description"]);

export type TaskAutoSaveStatus =
  | { state: "idle" | "saving" | "saved" | "unsaved"; message: null; field: null }
  | { state: "error"; message: string; field: TaskAutoSaveField };

export type TaskAutoSaveController = {
  /** Display values: the local draft when one exists, else the server value. */
  values: TaskAutoSaveValues;
  status: TaskAutoSaveStatus;
  /** True while any field holds a draft the server has not accepted yet. */
  hasUnsavedDrafts: boolean;
  setValue: (field: TaskAutoSaveField, value: string) => void;
  /** Commit the pending draft for one field now (blur/Enter). */
  flush: (field: TaskAutoSaveField) => void;
  /** Revert one field to the last known server value and cancel its write. */
  reset: (field: TaskAutoSaveField) => void;
  /** Re-apply the value whose write failed, keeping the error visible until it resolves. */
  retry: () => void;
  dismissError: () => void;
};

type ConfirmedValue = {
  /** Value the server accepted. */
  value: string;
  /** Server-rendered value the write was based on. */
  serverValue: string;
};

type FieldError = { field: TaskAutoSaveField; message: string };

/**
 * Optimistic auto-save for the task drawer's scalar fields.
 *
 * The server stays authoritative: every write goes through the canonical
 * single-field patch and a successful write asks the page for a fresh render.
 * The local draft only bridges the round trip, and it is dropped as soon as
 * the server-rendered value changes, so an edit made elsewhere is never hidden
 * by a stale overlay.
 *
 * Hard cases:
 * - Per-field monotonic sequence numbers mean only the newest request may
 *   report success, roll back or clear the pending flag. A stale failure can
 *   never undo a newer save.
 * - Text edits also carry an edit version, so a failed write does not roll back
 *   text the user typed after submitting it.
 * - On failure the field reverts to the last server-confirmed value and the
 *   message stays visible with a retry action; no success state is shown for a
 *   write that did not persist.
 */
export function useTaskAutoSave({
  taskId,
  values,
  action,
  returnTo,
  onSaved,
}: {
  taskId: string;
  values: TaskAutoSaveValues;
  action: TaskFieldDraftAction;
  returnTo: string;
  /** Called once per accepted write so the page can revalidate. */
  onSaved?: () => void;
}): TaskAutoSaveController {
  const [drafts, setDrafts] = useState<Partial<Record<TaskAutoSaveField, string>>>({});
  const [confirmed, setConfirmed] = useState<
    Partial<Record<TaskAutoSaveField, ConfirmedValue>>
  >({});
  const [inFlight, setInFlight] = useState<Partial<Record<TaskAutoSaveField, number>>>({});
  const [error, setError] = useState<FieldError | null>(null);
  const [savedCount, setSavedCount] = useState(0);

  const draftsRef = useRef(drafts);
  const valuesRef = useRef(values);
  const actionRef = useRef(action);
  const returnToRef = useRef(returnTo);
  const onSavedRef = useRef(onSaved);
  const taskIdRef = useRef(taskId);

  // Keep the callbacks and debounce timers pointed at the current props without
  // reading refs during render.
  useEffect(() => {
    draftsRef.current = drafts;
    valuesRef.current = values;
    actionRef.current = action;
    returnToRef.current = returnTo;
    onSavedRef.current = onSaved;
    taskIdRef.current = taskId;
  });

  const timersRef = useRef<
    Partial<Record<TaskAutoSaveField, ReturnType<typeof setTimeout>>>
  >({});
  const sequenceRef = useRef<Partial<Record<TaskAutoSaveField, number>>>({});
  const editVersionRef = useRef<Partial<Record<TaskAutoSaveField, number>>>({});
  const inFlightValueRef = useRef<Partial<Record<TaskAutoSaveField, string>>>({});
  const failedRef = useRef<{ field: TaskAutoSaveField; value: string } | null>(null);

  const clearTimer = useCallback((field: TaskAutoSaveField) => {
    const timer = timersRef.current[field];
    if (timer === undefined) return;
    clearTimeout(timer);
    delete timersRef.current[field];
  }, []);

  const clearAllTimers = useCallback(() => {
    for (const timer of Object.values(timersRef.current)) {
      if (timer !== undefined) clearTimeout(timer);
    }
    timersRef.current = {};
  }, []);

  useEffect(() => clearAllTimers, [clearAllTimers]);

  const submit = useCallback(
    async (field: TaskAutoSaveField, value: string, editVersion: number) => {
      const sequence = (sequenceRef.current[field] ?? 0) + 1;
      sequenceRef.current[field] = sequence;
      const serverValue = valuesRef.current[field];
      inFlightValueRef.current[field] = value;
      setInFlight((previous) => ({ ...previous, [field]: sequence }));
      setSavedCount(0);

      const formData = new FormData();
      formData.set("taskId", taskIdRef.current);
      formData.set("field", field);
      formData.set("value", value);
      formData.set("returnTo", returnToRef.current);

      let result: Awaited<ReturnType<TaskFieldDraftAction>>;
      try {
        result = await actionRef.current(EMPTY_TASK_FIELD_DRAFT_STATE, formData);
      } catch {
        // Only the newest request may report or roll back.
        if (sequenceRef.current[field] !== sequence) return;
        failedRef.current = { field, value };
        if ((editVersionRef.current[field] ?? 0) === editVersion) {
          setDrafts((previous) => {
            if (previous[field] !== value) return previous;
            const next = { ...previous };
            delete next[field];
            return next;
          });
        }
        setError({
          field,
          message: "Unable to save right now. Check your connection and try again.",
        });
        return;
      } finally {
        if (sequenceRef.current[field] === sequence) {
          delete inFlightValueRef.current[field];
          setInFlight((previous) => {
            const next = { ...previous };
            delete next[field];
            return next;
          });
        }
      }

      // A newer request owns this field now; its result decides the outcome.
      if (sequenceRef.current[field] !== sequence) return;

      if (result.errorMessage) {
        failedRef.current = { field, value };
        if ((editVersionRef.current[field] ?? 0) === editVersion) {
          setDrafts((previous) => {
            if (previous[field] !== value) return previous;
            const next = { ...previous };
            delete next[field];
            return next;
          });
        }
        setError({ field, message: result.errorMessage });
        return;
      }

      failedRef.current = null;
      setError((current) => (current?.field === field ? null : current));
      if ((editVersionRef.current[field] ?? 0) === editVersion) {
        // Bridge the gap until the refreshed server value arrives. Once the
        // server-rendered value changes (accepted write or a concurrent edit),
        // `values` wins again.
        setConfirmed((previous) => ({
          ...previous,
          [field]: { value, serverValue },
        }));
        setDrafts((previous) => {
          if (previous[field] !== value) return previous;
          const next = { ...previous };
          delete next[field];
          return next;
        });
        setSavedCount((count) => count + 1);
      }
      onSavedRef.current?.();
    },
    [],
  );

  const setValue = useCallback(
    (field: TaskAutoSaveField, value: string) => {
      const editVersion = (editVersionRef.current[field] ?? 0) + 1;
      editVersionRef.current[field] = editVersion;
      clearTimer(field);
      setSavedCount(0);
      setError((current) => (current?.field === field ? null : current));
      failedRef.current = null;

      if (value === valuesRef.current[field]) {
        // Back at the saved value: nothing to write.
        setDrafts((previous) => {
          const next = { ...previous };
          delete next[field];
          return next;
        });
        return;
      }

      setDrafts((previous) => ({ ...previous, [field]: value }));

      // An empty title is refused locally: the server would reject it, and a
      // rollback would fight the error hint the field already shows.
      if (field === "title" && value.trim() === "") return;

      if (IMMEDIATE_FIELDS.has(field)) {
        void submit(field, value, editVersion);
        return;
      }
      if (BLUR_ONLY_FIELDS.has(field)) return;

      timersRef.current[field] = setTimeout(() => {
        delete timersRef.current[field];
        const draft = draftsRef.current[field];
        if (draft === undefined || draft === valuesRef.current[field]) return;
        // The same value is already on the wire; a second write adds nothing.
        if (inFlightValueRef.current[field] === draft) return;
        void submit(field, draft, editVersionRef.current[field] ?? editVersion);
      }, TASK_AUTO_SAVE_DEBOUNCE_MS);
    },
    [clearTimer, submit],
  );

  const flush = useCallback(
    (field: TaskAutoSaveField) => {
      clearTimer(field);
      const draft = draftsRef.current[field];
      if (draft === undefined) return;
      if (draft === valuesRef.current[field]) return;
      if (field === "title" && draft.trim() === "") return;
      if (inFlightValueRef.current[field] === draft) return;
      void submit(field, draft, editVersionRef.current[field] ?? 0);
    },
    [clearTimer, submit],
  );

  const reset = useCallback(
    (field: TaskAutoSaveField) => {
      clearTimer(field);
      editVersionRef.current[field] = (editVersionRef.current[field] ?? 0) + 1;
      failedRef.current = null;
      setDrafts((previous) => {
        const next = { ...previous };
        delete next[field];
        return next;
      });
      setError((current) => (current?.field === field ? null : current));
    },
    [clearTimer],
  );

  const retry = useCallback(() => {
    const failed = failedRef.current;
    if (!failed || error?.field !== failed.field) return;
    const editVersion = (editVersionRef.current[failed.field] ?? 0) + 1;
    editVersionRef.current[failed.field] = editVersion;
    setDrafts((previous) => ({ ...previous, [failed.field]: failed.value }));
    setError(null);
    void submit(failed.field, failed.value, editVersion);
  }, [error, submit]);

  const dismissError = useCallback(() => {
    failedRef.current = null;
    setError(null);
  }, []);

  const effectiveValues: TaskAutoSaveValues = { ...values };
  for (const field of TASK_AUTO_SAVE_FIELDS) {
    const draft = drafts[field];
    if (draft !== undefined) {
      effectiveValues[field] = draft;
      continue;
    }
    const saved = confirmed[field];
    if (saved && values[field] === saved.serverValue) {
      effectiveValues[field] = saved.value;
    }
  }

  const hasUnsavedDrafts = Object.keys(drafts).length > 0;
  const saving = Object.keys(inFlight).length > 0;
  let status: TaskAutoSaveStatus;
  if (error) {
    status = { state: "error", message: error.message, field: error.field };
  } else if (saving) {
    status = { state: "saving", message: null, field: null };
  } else if (hasUnsavedDrafts) {
    status = { state: "unsaved", message: null, field: null };
  } else if (savedCount > 0) {
    status = { state: "saved", message: null, field: null };
  } else {
    status = { state: "idle", message: null, field: null };
  }

  return {
    values: effectiveValues,
    status,
    hasUnsavedDrafts,
    setValue,
    flush,
    reset,
    retry,
    dismissError,
  };
}

export const TASK_AUTO_SAVE_LABELS: Record<TaskAutoSaveField, string> = {
  title: "Title",
  description: "Description",
  status: "Status",
  priority: "Priority",
  startDate: "Start date",
  dueDate: "Due date",
  estimateMinutes: "Estimate",
  blockedReason: "Blocked reason",
};
