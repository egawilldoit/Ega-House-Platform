import Link from "next/link";
import { memo } from "react";

import { LiveDuration } from "@/components/timer/live-duration";
import { ForgotToStopBanner } from "@/components/timer/forgot-to-stop-banner";
import { TimerStopForm } from "@/components/timer/timer-stop-form";
import { Badge } from "@/components/ui/badge";
import {
  formatDisplayCount,
  formatDisplayDateTime,
  formatDisplayDuration,
  formatDisplayEstimate,
} from "@/lib/presentation-format";
import { formatTaskToken, getTaskStatusTone } from "@/lib/task-domain";
import type { Tables } from "@/lib/supabase/database.types";

type ActiveTimerSession = Pick<Tables<"task_sessions">, "id" | "started_at" | "task_id"> & {
  tasks:
    | (Pick<
        Tables<"tasks">,
        "id" | "title" | "description" | "status" | "priority"
      > & {
        goals: Pick<Tables<"goals">, "title"> | null;
        projects: Pick<Tables<"projects">, "name" | "slug"> | null;
      })
    | null;
};

type ActiveTimerDisplayProps = {
  session: ActiveTimerSession;
  taskContextHref?: string | null;
  hasSessionConflict?: boolean;
  /** Seconds tracked on this task in the owner's current local day. */
  taskTodaySeconds?: number;
  /** Lifetime seconds tracked on this task. */
  taskTrackedTotalSeconds?: number;
  /** Distinct owner-local days with tracked time on this task. */
  taskActiveDayCount?: number;
  /** `tasks.estimate_minutes`; a positive value shows effort-vs-estimate. */
  taskEstimateMinutes?: number | null;
  /** Latest note saved for this task, even when it came from an older session. */
  handoffNote?: string | null;
  timezone?: string;
};

/**
 * The active session, dominant on the Timer surface.
 *
 * Elapsed time stays in the isolated `LiveDuration` leaf so the one-second tick
 * never re-renders this tree.
 */
function ActiveTimerDisplayComponent({
  session,
  taskContextHref,
  hasSessionConflict = false,
  taskTodaySeconds,
  taskTrackedTotalSeconds,
  taskActiveDayCount,
  taskEstimateMinutes,
  handoffNote,
  timezone,
}: ActiveTimerDisplayProps) {
  const hasTaskTotals = typeof taskTrackedTotalSeconds === "number";
  const estimateSeconds =
    typeof taskEstimateMinutes === "number" && taskEstimateMinutes > 0
      ? taskEstimateMinutes * 60
      : null;
  const estimatePercent =
    estimateSeconds && hasTaskTotals
      ? Math.min(100, Math.max(0, (taskTrackedTotalSeconds / estimateSeconds) * 100))
      : null;

  return (
    <div
      className="active-timer-card flex flex-col gap-5"
      data-testid="active-timer-display"
    >
      <ForgotToStopBanner
        sessionId={session.id}
        startedAt={session.started_at}
        stopDisabled={hasSessionConflict}
      />

      <div className="active-timer-display-grid">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="active">
              <span className="live-dot" aria-hidden="true" />
              Running now
            </Badge>
            <Badge tone={getTaskStatusTone(session.tasks?.status ?? "todo")}>
              {formatTaskToken(session.tasks?.status ?? "todo")}
            </Badge>
            <Badge tone="muted">{formatTaskToken(session.tasks?.priority ?? "medium")}</Badge>
          </div>

          <div>
            <p className="text-[length:var(--text-section)] font-semibold tracking-[var(--tracking-tight)] text-[color:var(--ega-text)]">
              {session.tasks?.title ?? "Untitled task"}
            </p>
            <p className="mt-1 text-[length:var(--text-meta-lg)] text-[color:var(--ega-text-secondary)]">
              {session.tasks?.projects?.name ?? "Unknown project"}
              {session.tasks?.goals?.title ? ` · ${session.tasks.goals.title}` : ""}
            </p>
          </div>

          {session.tasks?.description ? (
            <p className="max-w-[70ch] text-[length:var(--text-body)] leading-[var(--leading-relaxed)] text-[color:var(--ega-text-secondary)]">
              {session.tasks.description}
            </p>
          ) : null}

          {handoffNote ? (
            <div className="max-w-[70ch] rounded-[var(--radius-md)] border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] px-3 py-2">
              <p className="glass-label">Where you left off</p>
              <p className="mt-1 text-[length:var(--text-body)] leading-[var(--leading-relaxed)] text-[color:var(--ega-text)]">
                {handoffNote}
              </p>
            </div>
          ) : null}

          <dl className="flex flex-wrap gap-x-6 gap-y-2">
            <div>
              <dt className="text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
                Started
              </dt>
              <dd className="tabular-nums text-[length:var(--text-body)] font-medium">
                {formatDisplayDateTime(session.started_at, { timezone })}
              </dd>
            </div>
          </dl>

          {hasTaskTotals ? (
            <div
              className="flex max-w-[42ch] flex-col gap-1.5"
              data-testid="active-task-effort"
            >
              <p className="text-[length:var(--text-body)] font-medium tabular-nums text-[color:var(--ega-text)]">
                {formatDisplayDuration(taskTodaySeconds ?? 0)} today ·{" "}
                {formatDisplayDuration(taskTrackedTotalSeconds)} total ·{" "}
                {formatDisplayCount(taskActiveDayCount ?? 0)} day
                {(taskActiveDayCount ?? 0) === 1 ? "" : "s"}
              </p>
              {estimateSeconds && estimatePercent !== null ? (
                <div className="flex flex-col gap-1">
                  <div className="progress-track" aria-hidden="true">
                    <div
                      className="progress-fill"
                      style={{ width: `${Math.round(estimatePercent)}%` }}
                    />
                  </div>
                  <p className="text-[length:var(--text-meta)] tabular-nums text-[color:var(--ega-text-secondary)]">
                    {formatDisplayDuration(taskTrackedTotalSeconds)} /{" "}
                    {formatDisplayEstimate(taskEstimateMinutes)} estimate
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <LiveDuration startedAt={session.started_at} label="Elapsed" />
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--ega-divider)] pt-4">
        <TimerStopForm
          sessionId={session.id}
          returnTo="/timer"
          disabled={hasSessionConflict}
          size="lg"
        >
          Stop session
        </TimerStopForm>
        {taskContextHref ? (
          <Link
            href={taskContextHref}
            className="btn-instrument btn-instrument-muted flex h-9 items-center px-3.5 text-sm"
          >
            Open task
          </Link>
        ) : null}
      </div>
    </div>
  );
}

export const ActiveTimerDisplay = memo(ActiveTimerDisplayComponent);
