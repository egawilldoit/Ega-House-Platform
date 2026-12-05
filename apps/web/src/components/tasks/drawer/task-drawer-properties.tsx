"use client";

import { formatTaskToken } from "@/lib/task-domain";
import { formatDisplayDuration } from "@/lib/presentation-format";
import type { TaskDrawerDetail } from "@/lib/services/task-service";
import type { TaskFieldDraftAction } from "@/lib/task-field-draft";
import { EstimateVsActualBadge } from "@/components/tasks/estimate-vs-actual-badge";
import { StatusIcon, type TaskStatusIconName } from "@/components/ui/status-icon";
import { PriorityIcon, type TaskPriorityIconName } from "@/components/ui/priority-icon";

import { TaskDrawerDetailForm } from "./task-drawer-detail-form";
import {
  TASK_AUTO_SAVE_LABELS,
  useTaskAutoSave,
  type TaskAutoSaveStatus,
} from "./use-task-autosave";

const KNOWN_STATUSES: TaskStatusIconName[] = ["todo", "in_progress", "done", "blocked"];
const KNOWN_PRIORITIES: TaskPriorityIconName[] = ["low", "medium", "high", "urgent"];

function isStatus(value: string): value is TaskStatusIconName {
  return (KNOWN_STATUSES as string[]).includes(value);
}

function isPriority(value: string): value is TaskPriorityIconName {
  return (KNOWN_PRIORITIES as string[]).includes(value);
}

function statusLabel(status: TaskStatusIconName) {
  return status.replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase());
}

type PropertyFieldProps = {
  label: string;
  value: string;
  type?: "date" | "number";
  options?: Array<{ value: string; label: string }>;
  /** Reports every local change; the drawer controller decides when to write. */
  onChange: (value: string) => void;
  /** Commits a pending draft (blur for typed fields). */
  onBlur: () => void;
};

/**
 * One-field inline editor backed by the drawer's optimistic auto-save.
 *
 * Nothing is written from here: the control only reports the local value, so a
 * picker change and a typed field share one request-sequencing owner in the
 * drawer instead of one save button per field.
 */
function PropertyField({
  label,
  value,
  type,
  options,
  onChange,
  onBlur,
}: PropertyFieldProps) {
  return (
    <span className="flex items-center gap-1">
      {options ? (
        <select
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          className="h-7 rounded-[var(--radius-sm)] border border-[var(--ega-border)] bg-[var(--ega-surface)] px-1.5 text-xs text-[color:var(--ega-text)]"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          aria-label={label}
          type={type ?? "text"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          className="h-7 rounded-[var(--radius-sm)] border border-[var(--ega-border)] bg-[var(--ega-surface)] px-1.5 text-xs text-[color:var(--ega-text)]"
        />
      )}
    </span>
  );
}

/**
 * The drawer's single save indicator.
 *
 * One line for every field: a failed write is never presented as saved, and a
 * stale success cannot replace a newer error because the controller only lets
 * the newest request update it.
 */
function AutoSaveIndicator({
  status,
  onRetry,
  onDismiss,
}: {
  status: TaskAutoSaveStatus;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  if (status.state === "idle") return null;

  if (status.state === "error") {
    return (
      <div
        role="alert"
        className="mt-2 flex flex-wrap items-center gap-2 text-[length:var(--text-meta)] text-[color:var(--status-overdue)]"
      >
        <span>
          {TASK_AUTO_SAVE_LABELS[status.field]} was not saved: {status.message}
        </span>
        <button type="button" onClick={onRetry} className="underline underline-offset-2">
          Retry
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="text-[color:var(--ega-text-tertiary)] underline underline-offset-2"
        >
          Dismiss
        </button>
      </div>
    );
  }

  const label =
    status.state === "saving"
      ? "Saving…"
      : status.state === "unsaved"
        ? "Unsaved changes"
        : "Saved";

  return (
    <p
      role="status"
      aria-live="polite"
      className="mt-2 text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]"
    >
      {label}
    </p>
  );
}

export type TaskDrawerPropertiesProps = {
  task: TaskDrawerDetail;
  /** State-returning single-field save, passed from the page. */
  action: TaskFieldDraftAction;
  /** Current drawer URL, used for cache revalidation after a save. */
  returnTo: string;
  /** Called while a draft differs from the saved row. */
  onDirtyChange?: (dirty: boolean) => void;
};

/**
 * Editable task properties for the drawer.
 *
 * Mounted with a task-scoped key, so drafts, request sequences and errors never
 * leak from one task to the next. The controller is the only optimistic state
 * owner; the server row stays the authority and every accepted write asks the
 * page for a fresh render.
 */
export function TaskDrawerProperties({
  task,
  action,
  returnTo,
  onDirtyChange,
}: TaskDrawerPropertiesProps) {
  const autoSave = useTaskAutoSave({
    taskId: task.id,
    values: {
      title: task.title,
      description: task.description ?? "",
      status: task.status,
      priority: task.priority,
      startDate: task.start_date ?? "",
      dueDate: task.due_date ?? "",
      estimateMinutes:
        task.estimate_minutes === null ? "" : String(task.estimate_minutes),
      blockedReason: task.blocked_reason ?? "",
    },
    action,
    returnTo,
    // No onSaved router.refresh(): the field-draft action revalidates this
    // route (returnTo) after a successful write, streaming the saved row back.
  });

  return (
    <>
      <AutoSaveIndicator
        status={autoSave.status}
        onRetry={autoSave.retry}
        onDismiss={autoSave.dismissError}
      />

      <TaskDrawerDetailForm autoSave={autoSave} onDirtyChange={onDirtyChange} />

      <dl className="mt-4 grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-y-2 text-sm">
        <dt className="text-[color:var(--ega-text-tertiary)]">Status</dt>
        <dd className="flex items-center gap-1.5 text-[color:var(--ega-text)]">
          {isStatus(task.status) ? <StatusIcon status={task.status} decorative /> : null}
          <PropertyField
            label="Status"
            value={autoSave.values.status}
            onChange={(value) => autoSave.setValue("status", value)}
            onBlur={() => autoSave.flush("status")}
            options={KNOWN_STATUSES.filter(
              // Blocked requires a reason, which this stage cannot capture yet;
              // offering it would always fail validation.
              (status) => status !== "blocked" || Boolean(task.blocked_reason),
            ).map((status) => ({ value: status, label: statusLabel(status) }))}
          />
        </dd>
        <dt className="text-[color:var(--ega-text-tertiary)]">Priority</dt>
        <dd className="flex items-center gap-1.5 text-[color:var(--ega-text)]">
          {isPriority(task.priority) ? (
            <PriorityIcon priority={task.priority} decorative />
          ) : null}
          <PropertyField
            label="Priority"
            value={autoSave.values.priority}
            onChange={(value) => autoSave.setValue("priority", value)}
            onBlur={() => autoSave.flush("priority")}
            options={KNOWN_PRIORITIES.map((priority) => ({
              value: priority,
              label: formatTaskToken(priority),
            }))}
          />
        </dd>
        <dt className="text-[color:var(--ega-text-tertiary)]">Start</dt>
        <dd className="text-[color:var(--ega-text)]">
          <PropertyField
            label="Start date"
            value={autoSave.values.startDate}
            onChange={(value) => autoSave.setValue("startDate", value)}
            onBlur={() => autoSave.flush("startDate")}
            type="date"
          />
        </dd>
        <dt className="text-[color:var(--ega-text-tertiary)]">Due</dt>
        <dd className="text-[color:var(--ega-text)]">
          <PropertyField
            label="Due date"
            value={autoSave.values.dueDate}
            onChange={(value) => autoSave.setValue("dueDate", value)}
            onBlur={() => autoSave.flush("dueDate")}
            type="date"
          />
        </dd>
        <dt className="text-[color:var(--ega-text-tertiary)]">Estimate</dt>
        <dd className="flex items-center gap-1 text-[color:var(--ega-text)]">
          <PropertyField
            label="Estimate minutes"
            value={autoSave.values.estimateMinutes}
            onChange={(value) => autoSave.setValue("estimateMinutes", value)}
            onBlur={() => autoSave.flush("estimateMinutes")}
            type="number"
          />
          <span className="text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]">
            min
          </span>
        </dd>
        <dt className="text-[color:var(--ega-text-tertiary)]">Tracked</dt>
        <dd className="flex flex-wrap items-center gap-1.5 text-[color:var(--ega-text)]">
          {task.tracked_seconds === null ? (
            <span className="text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
              Tracked time is unavailable right now. Refresh to retry.
            </span>
          ) : task.estimate_minutes !== null ? (
            <EstimateVsActualBadge
              estimateMinutes={task.estimate_minutes}
              trackedSeconds={task.tracked_seconds}
              hasOpenSession={task.has_open_session}
            />
          ) : (
            <span className="text-[length:var(--text-body)]">
              {formatDisplayDuration(task.tracked_seconds, "minute")}
              {task.has_open_session ? " · running" : ""}
            </span>
          )}
        </dd>
        {task.status === "blocked" ? (
          <>
            <dt className="text-[color:var(--ega-text-tertiary)]">Blocked reason</dt>
            <dd className="text-[color:var(--ega-text)]">
              <PropertyField
                label="Blocked reason"
                value={autoSave.values.blockedReason}
                onChange={(value) => autoSave.setValue("blockedReason", value)}
                onBlur={() => autoSave.flush("blockedReason")}
              />
            </dd>
          </>
        ) : null}
      </dl>
    </>
  );
}
