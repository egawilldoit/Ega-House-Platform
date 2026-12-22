"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useActionState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";

import type { CreateManualSessionFormState } from "@/app/(workspace)/timer/actions";
import { formatDisplayDuration } from "@/lib/presentation-format";
import { parseDurationMinutes } from "@/lib/timer-domain";

import { Button } from "../ui/button";
import { PendingSubmitButton } from "../ui/pending-submit-button";

export type ManualSessionTaskOption = {
  id: string;
  title: string;
  projectName: string | null;
};

export type CreateManualSessionAction = (
  state: CreateManualSessionFormState,
  formData: FormData,
) => Promise<CreateManualSessionFormState>;

export type ManualSessionPrefill = {
  /** Owner-local YYYY-MM-DD. */
  date?: string;
  /** Owner-local HH:MM wall time. */
  startTime?: string;
  endTime?: string;
};

type ManualSessionDialogProps = {
  tasks: readonly ManualSessionTaskOption[];
  /** Owner-local YYYY-MM-DD used as the initial date. */
  todayDate: string;
  action: CreateManualSessionAction;
  /** Optional gap prefill; the form always starts in Start / End mode. */
  prefill?: ManualSessionPrefill;
  triggerLabel?: string;
  triggerAriaLabel?: string;
  triggerTitle?: string;
  triggerClassName?: string;
};

type EntryMode = "times" | "duration";

function FieldCard({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] p-4">
      <p className="glass-label">{label}</p>
      {children}
    </section>
  );
}

function getExplicitDurationLabel(startTime: string, endTime: string) {
  if (!/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) {
    return null;
  }

  const toMinutes = (value: string) => {
    const [hours, minutes] = value.split(":").map(Number);
    return (hours ?? 0) * 60 + (minutes ?? 0);
  };
  const durationMinutes = toMinutes(endTime) - toMinutes(startTime);
  return durationMinutes > 0 ? formatDisplayDuration(durationMinutes * 60) : null;
}

function ManualSessionPanel({
  tasks,
  todayDate,
  action,
  prefill,
  onClose,
}: ManualSessionDialogProps & { onClose: () => void }) {
  const router = useRouter();
  const formId = useId();
  const [state, formAction] = useActionState(action, {
    errorMessage: null,
    successMessage: null,
  } satisfies CreateManualSessionFormState);

  const [mode, setMode] = useState<EntryMode>("times");
  const [startTimeValue, setStartTimeValue] = useState(prefill?.startTime ?? "");
  const [endTimeValue, setEndTimeValue] = useState(prefill?.endTime ?? "");
  const [durationValue, setDurationValue] = useState("");

  const durationPreview = useMemo(() => {
    if (mode === "duration") {
      const minutes = parseDurationMinutes(durationValue);
      return minutes !== null && minutes > 0
        ? formatDisplayDuration(minutes * 60)
        : null;
    }

    return getExplicitDurationLabel(startTimeValue, endTimeValue);
  }, [mode, durationValue, startTimeValue, endTimeValue]);

  useEffect(() => {
    if (!state.successMessage) return;
    // The action revalidated /timer; refresh the current route so KPIs, Today's
    // focus and Recent sessions reflect the new row, then close the dialog.
    router.refresh();
    onClose();
  }, [state.successMessage, router, onClose]);

  const noTasks = tasks.length === 0;
  const errorId = `${formId}-error`;
  const durationId = `${formId}-duration-preview`;

  return (
    <form action={formAction} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--ega-border)] px-5 pb-4 pt-5 sm:px-6">
        <div className="min-w-0 space-y-1.5">
          <DialogPrimitive.Title className="text-[length:var(--text-section)] font-semibold tracking-[var(--tracking-tight)] text-[color:var(--ega-text)]">
            Log session
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="text-[length:var(--text-body)] leading-[var(--leading-relaxed)] text-[color:var(--ega-text-secondary)]">
            Record work you completed without a running timer.
          </DialogPrimitive.Description>
        </div>
        <DialogPrimitive.Close asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 w-9 shrink-0 rounded-full p-0"
            aria-label="Close log session"
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DialogPrimitive.Close>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 sm:px-6">
        <FieldCard label="Task">
          <label htmlFor={`${formId}-task`} className="form-label">
            Task
          </label>
          <select
            id={`${formId}-task`}
            name="taskId"
            defaultValue={tasks[0]?.id ?? ""}
            disabled={noTasks}
            className="input-instrument h-9 w-full text-sm"
          >
            {noTasks ? <option value="">No active tasks available</option> : null}
            {tasks.map((task) => (
              <option key={task.id} value={task.id}>
                {task.projectName ? `${task.title} · ${task.projectName}` : task.title}
              </option>
            ))}
          </select>
        </FieldCard>

        <FieldCard label="Date">
          <label htmlFor={`${formId}-date`} className="form-label">
            Date
          </label>
          <input
            id={`${formId}-date`}
            name="date"
            type="date"
            defaultValue={prefill?.date ?? todayDate}
            className="input-instrument h-9 w-full text-sm"
          />
        </FieldCard>

        <FieldCard label="How to enter the time">
          <div
            role="group"
            aria-label="Time entry mode"
            className="flex flex-wrap gap-2"
          >
            <Button
              type="button"
              size="sm"
              variant={mode === "times" ? "secondary" : "ghost"}
              aria-pressed={mode === "times"}
              onClick={() => setMode("times")}
            >
              Start / End
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === "duration" ? "secondary" : "ghost"}
              aria-pressed={mode === "duration"}
              onClick={() => setMode("duration")}
            >
              Duration
            </Button>
          </div>
          <input type="hidden" name="mode" value={mode} />
        </FieldCard>

        {mode === "times" ? (
          <FieldCard label="Time">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${formId}-start`} className="form-label">
                  Start time
                </label>
                <input
                  id={`${formId}-start`}
                  name="startTime"
                  type="time"
                  value={startTimeValue}
                  onChange={(event) => setStartTimeValue(event.target.value)}
                  className="input-instrument h-9 w-full text-sm"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${formId}-end`} className="form-label">
                  End time
                </label>
                <input
                  id={`${formId}-end`}
                  name="endTime"
                  type="time"
                  value={endTimeValue}
                  onChange={(event) => setEndTimeValue(event.target.value)}
                  className="input-instrument h-9 w-full text-sm"
                />
              </div>
            </div>
          </FieldCard>
        ) : (
          <FieldCard label="Duration">
            <label htmlFor={`${formId}-duration`} className="form-label">
              Duration
            </label>
            <input
              id={`${formId}-duration`}
              name="duration"
              type="text"
              inputMode="text"
              placeholder="e.g. 45m, 1h 30m, 90m"
              value={durationValue}
              onChange={(event) => setDurationValue(event.target.value)}
              aria-describedby={durationId}
              className="input-instrument h-9 w-full text-sm"
            />
            <p
              id={durationId}
              className="text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]"
            >
              Ends at the current local time on the chosen date.
            </p>
          </FieldCard>
        )}

        <FieldCard label="Recorded duration">
          {durationPreview ? (
            <p className="tabular-nums text-[length:var(--text-body-lg)] font-semibold text-[color:var(--ega-text)]">
              {durationPreview}
            </p>
          ) : (
            <p className="text-[length:var(--text-meta-lg)] text-[color:var(--ega-text-secondary)]">
              Enter both times or a shorthand duration.
            </p>
          )}
        </FieldCard>
      </div>

      <div className="shrink-0 border-t border-[var(--ega-border)] px-5 py-4 sm:px-6">
        {state.errorMessage ? (
          <p
            id={errorId}
            role="alert"
            tabIndex={-1}
            className="feedback-block feedback-block-error mb-3"
          >
            {state.errorMessage}
          </p>
        ) : null}
        <input type="hidden" name="returnTo" value="/timer" />
        <div className="flex items-center justify-end gap-2">
          <DialogPrimitive.Close asChild>
            <Button type="button" variant="muted" size="md" onClick={onClose}>
              Cancel
            </Button>
          </DialogPrimitive.Close>
          <PendingSubmitButton
            type="submit"
            size="md"
            disabled={noTasks}
            pendingLabel="Logging…"
          >
            Log session
          </PendingSubmitButton>
        </div>
      </div>
    </form>
  );
}

export function ManualSessionDialog({
  tasks,
  todayDate,
  action,
  prefill,
  triggerLabel = "+ Log session",
  triggerAriaLabel = "Log a past session",
  triggerTitle = "Log a past session",
  triggerClassName = "flex h-8 items-center px-3 text-sm",
}: ManualSessionDialogProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);
  const noTasks = tasks.length === 0;

  useEffect(() => {
    if (wasOpenRef.current && !open) {
      triggerRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
      }}
    >
      <DialogPrimitive.Trigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="muted"
          size="md"
          disabled={noTasks}
          aria-label={triggerAriaLabel}
          title={
            noTasks
              ? "No active tasks available to log time"
              : triggerTitle
          }
          className={triggerClassName}
          onClick={(event) => event.currentTarget.focus()}
        >
          {triggerLabel}
        </Button>
      </DialogPrimitive.Trigger>

      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-[var(--ega-overlay)] transition-opacity" />
        <DialogPrimitive.Content
          aria-label="Log session"
          onCloseAutoFocus={(event) => {
            if (!triggerRef.current) return;
            event.preventDefault();
            triggerRef.current.focus();
          }}
          className="fixed left-1/2 top-1/2 z-[91] flex max-h-[min(50rem,calc(100dvh-2rem))] w-[calc(100vw-2rem)] max-w-[45rem] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-[var(--ega-border)] bg-[var(--ega-surface)] shadow-[var(--ega-shadow-lg)] outline-none"
        >
          {open ? (
            <ManualSessionPanel
              tasks={tasks}
              todayDate={todayDate}
              action={action}
              prefill={prefill}
              onClose={() => setOpen(false)}
            />
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
