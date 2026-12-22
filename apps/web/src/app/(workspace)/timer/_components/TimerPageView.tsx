import { Fragment } from "react";
import { Clock3, Play } from "lucide-react";

import { OwnerScopedRealtimeRefresh } from "@/components/realtime/owner-scoped-realtime-refresh";
import { ActiveTimerDisplay } from "@/components/timer/active-timer-display";
import { DeleteSessionButton } from "@/components/timer/delete-session-button";
import { SessionTimingEditor } from "@/components/timer/session-timing-editor";
import { TimerStopOutcomePrompt } from "@/components/timer/timer-stop-outcome-prompt";
import { TimerSyncStatus } from "@/components/timer/timer-sync-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DashboardSection } from "@/components/ui/dashboard-section";
import { EmptyState } from "@/components/ui/empty-state";
import { FilterPill } from "@/components/ui/filter-pill";
import { Metric } from "@/components/ui/metric";
import { OverflowTitle } from "@/components/ui/overflow-title";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { UntrackedTodaySection } from "@/components/timer/untracked-today-section";
import {
  formatDisplayCount,
  formatDisplayDate,
  formatDisplayDuration,
  formatDisplayEstimate,
  formatDisplayPercent,
  formatDisplayTimeRange,
} from "@/lib/presentation-format";
import {
  createManualSessionAction,
  deleteTimerSessionAction,
  resolveSessionConflictAction,
  startTimerAction,
  switchTimerAction,
  updateSessionTimingAction,
} from "../actions";
import {
  groupTimerSessionsByLocalDay,
  TIMER_HISTORY_VIEW_OPTIONS,
  type TimerHistoryView,
} from "../_lib/session-history";
import {
  getTimerStartEmptyStateCopy,
  getTimerStartTaskOptions,
  buildTimerTaskOptions,
} from "../task-selection";
import { getTaskContextHref } from "@/lib/task-navigation";
import type { TimerPageModel } from "../_lib/timer-page-model";

import { TaskCombobox } from "./task-combobox";
import { TimerSessionFilters } from "./timer-session-filters";

const DISTRIBUTION_COLORS = [
  "var(--ega-data-blue)",
  "var(--ega-data-orange)",
  "var(--ega-data-purple)",
  "var(--ega-data-green)",
  "var(--ega-data-yellow)",
  "var(--ega-data-slate)",
] as const;

const TASK_ROLLUP_BLOCK_LIMIT = 50;

function buildHistoryViewHref(view: TimerHistoryView, project: string | null) {
  const params = new URLSearchParams({ history: view });
  if (project) params.set("project", project);
  return `/timer?${params.toString()}#recent-sessions`;
}

function formatActiveDays(days: number) {
  return `${formatDisplayCount(days)} day${days === 1 ? "" : "s"}`;
}

export function TimerPageView({ model }: { model: TimerPageModel }) {
  const timezone = model.timezone ?? undefined;
  const groupTimezone = model.timezone ?? "UTC";
  const {
    stoppedTaskId,
    stoppedSessionId,
    ownerUserId,
    tasks,
    openSessions,
    todaySessions,
    todayTaskBreakdown,
    todayTotalDurationSeconds,
    weekTotalSeconds,
    sevenDayAvgSeconds,
    historyView,
    weekStartDate,
    weekEndDate,
    sessionHistory,
    sessionViewTotal,
    sessionHistoryTotal,
    sessionFilters,
    sessionProjectOptions,
    taskRollups,
    activeSession,
    activeHandoffNote,
    continueCandidate,
    taskTotalDurations,
    taskActiveDayCounts,
    taskEstimates,
  } = model;

  const recoveredExtraSessionCount = Math.max(0, openSessions.length - 1);
  const hasSessionConflict = recoveredExtraSessionCount > 0;
  const activeTaskContextHref = getTaskContextHref(
    activeSession?.task_id,
    activeSession?.tasks?.projects?.slug,
  );
  const topBreakdown = todayTaskBreakdown.slice(0, 6).map((row) => ({
    ...row,
    sharePercent:
      todayTotalDurationSeconds > 0
        ? (row.durationSeconds / todayTotalDurationSeconds) * 100
        : 0,
  }));
  const sessionControlTaskOptions = getTimerStartTaskOptions(tasks).slice(0, 100);
  const startableTaskIds = new Set(sessionControlTaskOptions.map((task) => task.id));
  const taskComboboxOptions = buildTimerTaskOptions(tasks, taskTotalDurations);
  const manualSessionTasks = tasks.map((task) => ({
    id: task.id,
    title: task.title,
    projectName: task.projects?.name ?? null,
  }));
  const sessionControlEmptyStateCopy = getTimerStartEmptyStateCopy(tasks.length);
  const stoppedTaskTitle = tasks.find((task) => task.id === stoppedTaskId)?.title ?? "this task";
  const showStoppedTaskPrompt = Boolean(!activeSession && stoppedTaskId);
  const sessionDayGroups = groupTimerSessionsByLocalDay(sessionHistory, groupTimezone);
  const taskTrackedTotalSeconds = activeSession
    ? taskTotalDurations[activeSession.task_id]
    : undefined;
  const activeTaskTodaySeconds = activeSession
    ? (todayTaskBreakdown.find((row) => row.taskId === activeSession.task_id)
        ?.durationSeconds ?? 0)
    : 0;
  const activeTaskActiveDayCount = activeSession
    ? (taskActiveDayCounts[activeSession.task_id] ?? 0)
    : 0;
  const activeTaskEstimateMinutes = activeSession
    ? (taskEstimates[activeSession.task_id] ?? null)
    : null;
  const hasAnyCompletedSessions = sessionHistoryTotal > 0;

  return (
    <div className="flex flex-col gap-6">
      <OwnerScopedRealtimeRefresh
        ownerUserId={ownerUserId}
        channelPrefix="timer"
        tables={["task_sessions", "tasks"]}
        reconcileOnVisibility={false}
      />
      <TimerSyncStatus surface="timer" ownerUserId={ownerUserId} />

      {hasSessionConflict ? (
        <div className="feedback-block feedback-block-warn justify-between">
          <p>
            {recoveredExtraSessionCount} extra open session
            {recoveredExtraSessionCount > 1 ? "s" : ""} detected. Resolve before starting new work.
          </p>
          <form action={resolveSessionConflictAction}>
            <input type="hidden" name="returnTo" value="/timer" />
            <PendingSubmitButton
              type="submit"
              variant="secondary"
              size="sm"
              pendingLabel="Resolving…"
            >
              Resolve
            </PendingSubmitButton>
          </form>
        </div>
      ) : null}

      {showStoppedTaskPrompt ? (
        <TimerStopOutcomePrompt
          taskId={stoppedTaskId ?? ""}
          taskTitle={stoppedTaskTitle}
          sessionId={stoppedSessionId}
          returnTo="/timer"
        />
      ) : null}

      {activeSession ? (
        <Card
          label="Current session"
          title="Focus in progress"
          level="hero"
        >
          <CardContent>
            <ActiveTimerDisplay
              session={activeSession}
              timezone={timezone}
              taskContextHref={activeTaskContextHref}
              hasSessionConflict={hasSessionConflict}
              taskTodaySeconds={activeTaskTodaySeconds}
              taskTrackedTotalSeconds={taskTrackedTotalSeconds}
              taskActiveDayCount={activeTaskActiveDayCount}
              taskEstimateMinutes={activeTaskEstimateMinutes}
              handoffNote={activeHandoffNote}
            />
          </CardContent>
        </Card>
      ) : (
        <Card
          label="Current session"
          action={<Badge tone="muted">Idle</Badge>}
          level="hero"
        >
          <CardContent className="py-6 sm:py-8">
            <div
              className={
                sessionControlTaskOptions.length > 0
                  ? "grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start"
                  : "max-w-3xl"
              }
            >
              <div className="flex min-w-0 flex-col gap-5">
                <div className="flex flex-col gap-1.5">
                  <h2 className="text-[length:var(--text-page)] font-semibold leading-[var(--leading-tight)] tracking-[var(--tracking-tight)] text-[color:var(--ega-text)]">
                    Start a focus session
                  </h2>
                  <p className="max-w-[60ch] text-[length:var(--text-body-lg)] leading-[var(--leading-relaxed)] text-[color:var(--ega-text-secondary)]">
                    Select a task, then start the timer.
                  </p>
                </div>

                {continueCandidate ? (
                  <div className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="glass-label">Continue where you left off</p>
                      <p className="mt-1 truncate text-[length:var(--text-body-lg)] font-medium text-[color:var(--ega-text)]">
                        {continueCandidate.taskTitle}
                      </p>
                      <p className="mt-0.5 text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
                        {`Today ${formatDisplayDuration(
                          continueCandidate.todaySeconds,
                        )} · Total ${formatDisplayDuration(
                          continueCandidate.totalSeconds,
                        )}`}
                      </p>
                    </div>
                    <form action={startTimerAction} className="shrink-0">
                      <input type="hidden" name="taskId" value={continueCandidate.taskId} />
                      <input type="hidden" name="returnTo" value="/timer" />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={hasSessionConflict}
                        aria-label={`Continue ${continueCandidate.taskTitle}`}
                        title={`Continue ${continueCandidate.taskTitle}`}
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Continue
                      </Button>
                    </form>
                  </div>
                ) : null}

                <form action={startTimerAction} className="flex flex-col gap-3">
                  <input type="hidden" name="returnTo" value="/timer" />
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-start">
                    <TaskCombobox
                      options={taskComboboxOptions}
                      emptyStateCopy={sessionControlEmptyStateCopy}
                      hasSessionConflict={hasSessionConflict}
                    />
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="timer-started-earlier" className="form-label">
                        Started earlier
                      </label>
                      <select
                        id="timer-started-earlier"
                        name="startedAtOffsetMinutes"
                        defaultValue="0"
                        disabled={hasSessionConflict || taskComboboxOptions.length === 0}
                        className="input-instrument h-8 w-full px-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <option value="0">Now</option>
                        <option value="15">15 min ago</option>
                        <option value="30">30 min ago</option>
                        <option value="60">1 hour ago</option>
                      </select>
                    </div>
                  </div>
                </form>
              </div>

              {sessionControlTaskOptions.length > 0 ? (
                <aside className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] p-4">
                  <p className="glass-label">Ready to track</p>
                  <p className="text-[length:var(--text-meta-lg)] text-[color:var(--ega-text-secondary)]">
                    {`${formatDisplayCount(sessionControlTaskOptions.length)} open task${
                      sessionControlTaskOptions.length === 1 ? "" : "s"
                    } available`}
                  </p>
                  <ul className="flex flex-col gap-1">
                    {sessionControlTaskOptions.slice(0, 3).map((task) => (
                      <li key={task.id} className="min-w-0">
                        <form action={switchTimerAction} className="min-w-0">
                          <input type="hidden" name="taskId" value={task.id} />
                          <input type="hidden" name="returnTo" value="/timer" />
                          <button
                            type="submit"
                            disabled={hasSessionConflict}
                            aria-label={`Start tracking ${task.title}`}
                            className="group flex w-full min-w-0 items-start gap-2 rounded-[var(--radius-sm)] px-1.5 py-1 text-left transition-colors duration-[var(--duration-fast)] hover:bg-[var(--ega-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ega-focus-outline)] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <span
                              aria-hidden="true"
                              className="mt-0.5 text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)] transition-colors duration-[var(--duration-fast)] group-hover:text-[color:var(--ega-text)]"
                            >
                              ▶
                            </span>
                            <span className="min-w-0 flex-1">
                              <OverflowTitle
                                title={task.title}
                                className="block truncate text-[length:var(--text-meta-lg)] text-[color:var(--ega-text)]"
                              />
                              {task.projects ? (
                                <span className="block truncate text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]">
                                  {task.projects.name}
                                </span>
                              ) : null}
                            </span>
                          </button>
                        </form>
                      </li>
                    ))}
                  </ul>
                </aside>
              ) : null}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="kpi-grid">
        <Card label="Today total">
          <CardContent>
            <Metric
              label="Tracked today"
              value={formatDisplayDuration(todayTotalDurationSeconds)}
              caption={
                todayTaskBreakdown.length > 0
                  ? `${formatDisplayCount(todayTaskBreakdown.length)} task${
                      todayTaskBreakdown.length === 1 ? "" : "s"
                    } tracked today`
                  : "No sessions captured today"
              }
            />
          </CardContent>
        </Card>
        <Card label="This Week">
          <CardContent>
            <Metric
              label="Tracked this week"
              value={formatDisplayDuration(weekTotalSeconds)}
              caption="Current week · server total"
            />
          </CardContent>
        </Card>
        <Card label="7-Day Daily Avg">
          <CardContent>
            <Metric
              label="Daily average"
              value={formatDisplayDuration(sevenDayAvgSeconds)}
              caption="Rolling 7 days"
            />
          </CardContent>
        </Card>
      </div>

      <DashboardSection
        title="Today's focus"
        description="Where today's tracked time went, by task."
      >
        <Card>
          {topBreakdown.length === 0 ? (
            <CardContent>
              <p className="text-[length:var(--text-meta-lg)] text-[color:var(--ega-text-secondary)]">
                No time tracked today — start a session to build today&apos;s distribution.
              </p>
            </CardContent>
          ) : (
            <CardContent>
              <div className="flex flex-col gap-3">
                {topBreakdown.map((row, index) => {
                  const color = DISTRIBUTION_COLORS[index % DISTRIBUTION_COLORS.length];
                  const taskTotalSeconds = taskTotalDurations[row.taskId] ?? row.durationSeconds;
                  const activeDays = taskActiveDayCounts[row.taskId] ?? 0;
                  const estimateMinutes = taskEstimates[row.taskId] ?? null;
                  const estimateSeconds =
                    typeof estimateMinutes === "number" && estimateMinutes > 0
                      ? estimateMinutes * 60
                      : null;
                  const estimatePercent = estimateSeconds
                    ? Math.min(
                        100,
                        Math.max(0, (taskTotalSeconds / estimateSeconds) * 100),
                      )
                    : null;
                  return (
                    <div key={row.taskId} className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                            style={{ background: color }}
                          />
                          <span className="min-w-0 truncate text-[length:var(--text-body)]">
                            {row.taskTitle}
                          </span>
                          {startableTaskIds.has(row.taskId) &&
                          row.taskId !== activeSession?.task_id ? (
                            <form action={switchTimerAction} className="shrink-0">
                              <input type="hidden" name="taskId" value={row.taskId} />
                              <input type="hidden" name="returnTo" value="/timer" />
                              <Button
                                type="submit"
                                variant="ghost"
                                size="sm"
                                aria-label={`Track ${row.taskTitle} again`}
                                title={`Track ${row.taskTitle} again`}
                                className="h-6 w-6 !px-0 text-[color:var(--ega-text-tertiary)]"
                              >
                                <Play className="h-3 w-3" aria-hidden="true" />
                              </Button>
                            </form>
                          ) : null}
                        </div>
                        <span className="shrink-0 tabular-nums text-[length:var(--text-meta-lg)] font-medium">
                          {formatDisplayPercent(row.sharePercent)}
                        </span>
                      </div>
                      <div className="progress-track" aria-hidden="true">
                        <div
                          className="progress-fill"
                          style={{
                            width: `${Math.round(row.sharePercent)}%`,
                            background: color,
                          }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <p className="text-[length:var(--text-meta)] tabular-nums text-[color:var(--ega-text-secondary)]">
                          {formatDisplayDuration(row.durationSeconds)} today ·{" "}
                          {formatDisplayDuration(taskTotalSeconds)} total ·{" "}
                          {formatActiveDays(activeDays)}
                        </p>
                        {estimateSeconds && estimatePercent !== null ? (
                          <p className="text-[length:var(--text-meta)] tabular-nums text-[color:var(--ega-text-tertiary)]">
                            {formatDisplayDuration(taskTotalSeconds)} /{" "}
                            {formatDisplayEstimate(estimateMinutes)} estimate
                          </p>
                        ) : null}
                      </div>
                      {estimateSeconds && estimatePercent !== null ? (
                        <div className="progress-track" aria-hidden="true">
                          <div
                            className="progress-fill"
                            style={{
                              width: `${Math.round(estimatePercent)}%`,
                              background: color,
                            }}
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          )}
        </Card>
      </DashboardSection>

      <UntrackedTodaySection
        timezone={model.timezone}
        nowIso={model.nowIso ?? null}
        sessions={todaySessions ?? []}
        tasks={manualSessionTasks}
        action={createManualSessionAction}
      />

      <DashboardSection
        id="recent-sessions"
        title="Recent sessions"
        description="Switch between today, this week and per-task rollups, or correct a session's timing."
      >
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ega-divider)] px-[18px] py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="glass-label">View</span>
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Session history view"
                data-testid="timer-history-switcher"
              >
                {TIMER_HISTORY_VIEW_OPTIONS.map((option) => (
                  <FilterPill
                    key={option.value}
                    href={buildHistoryViewHref(option.value, sessionFilters.project)}
                    label={option.label}
                    active={historyView === option.value}
                    ariaCurrent={historyView === option.value ? "page" : undefined}
                  />
                ))}
              </div>
            </div>
            {historyView === "week" ? (
              <p className="text-[length:var(--text-meta)] tabular-nums text-[color:var(--ega-text-secondary)]">
                Week of {formatDisplayDate(weekStartDate, "compact")} –{" "}
                {formatDisplayDate(weekEndDate, "compact")}
              </p>
            ) : null}
            {sessionFilters.project ? (
              <p className="text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
                Project filter: {sessionFilters.project} · applied to every view
              </p>
            ) : null}
          </div>
          {!hasAnyCompletedSessions ? (
            <CardContent>
              <EmptyState
                icon={Clock3}
                title="No completed sessions yet"
                description="Start a timer from a task to begin building session history."
              />
            </CardContent>
          ) : (
            <>
              <TimerSessionFilters
                project={sessionFilters.project}
                historyView={historyView}
                projects={sessionProjectOptions}
              />
              {historyView === "by_task" ? (
                taskRollups.length === 0 ? (
                  <CardContent>
                    <EmptyState
                      icon={Clock3}
                      title="No sessions match these filters"
                      description="Adjust or clear the project filter to bring task rollups back into view."
                    />
                  </CardContent>
                ) : (
                  <CardContent>
                    <div className="flex flex-col gap-2" data-testid="timer-task-rollups">
                      {taskRollups.map((rollup) => (
                        <details
                          key={rollup.taskId}
                          className="group rounded-[var(--radius-md)] border border-[var(--ega-border)]"
                          data-testid={`timer-task-rollup-${rollup.taskId}`}
                        >
                          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors duration-[var(--duration-fast)] hover:bg-[var(--ega-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ega-focus-outline)]">
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                aria-hidden="true"
                                className="shrink-0 text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)] transition-transform duration-[var(--duration-fast)] group-open:rotate-90 motion-reduce:transition-none"
                              >
                                ▸
                              </span>
                              <span className="flex min-w-0 flex-col">
                                <span className="truncate text-[length:var(--text-body)] font-medium text-[color:var(--ega-text)]">
                                  {rollup.taskTitle}
                                </span>
                                <span className="truncate text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
                                  {rollup.projectName} ·{" "}
                                  {formatDisplayCount(rollup.sessionCount)} session
                                  {rollup.sessionCount === 1 ? "" : "s"} ·{" "}
                                  {formatActiveDays(rollup.dayCount)}
                                </span>
                              </span>
                            </span>
                            <span className="shrink-0 tabular-nums text-[length:var(--text-body)] font-semibold">
                              {formatDisplayDuration(rollup.totalSeconds)}
                            </span>
                          </summary>
                          <div className="flex flex-col gap-2 border-t border-[var(--ega-divider)] px-4 py-3">
                            <p className="text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]">
                              {rollup.firstDate === rollup.lastDate || !rollup.lastDate
                                ? formatDisplayDate(rollup.firstDate, "detail")
                                : `${formatDisplayDate(rollup.firstDate, "compact")} – ${formatDisplayDate(rollup.lastDate, "compact")}`}
                            </p>
                            {rollup.latestHandoffNote ? (
                              <p className="text-[length:var(--text-meta-lg)] leading-[var(--leading-relaxed)] text-[color:var(--ega-text-secondary)]">
                                <span className="glass-label">Latest note</span>{" "}
                                {rollup.latestHandoffNote}
                              </p>
                            ) : null}
                            <ul className="flex flex-col gap-1.5">
                              {rollup.rows.slice(0, TASK_ROLLUP_BLOCK_LIMIT).map((entry) => (
                                <li
                                  key={entry.id}
                                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[length:var(--text-meta-lg)]"
                                >
                                  <span className="tabular-nums text-[color:var(--ega-text-secondary)]">
                                    {formatDisplayDate(entry.startedAt, "compact", timezone)} ·{" "}
                                    {formatDisplayTimeRange(entry.startedAt, entry.endedAt, {
                                      timezone,
                                    })}
                                  </span>
                                  <span className="shrink-0 tabular-nums font-medium text-[color:var(--ega-text)]">
                                    {formatDisplayDuration(entry.durationSeconds, "second")}
                                  </span>
                                </li>
                              ))}
                            </ul>
                            {rollup.rows.length > TASK_ROLLUP_BLOCK_LIMIT ? (
                              <p className="text-[length:var(--text-meta)] text-[color:var(--ega-text-tertiary)]">
                                Showing the latest {formatDisplayCount(TASK_ROLLUP_BLOCK_LIMIT)}{" "}
                                of {formatDisplayCount(rollup.sessionCount)} blocks.
                              </p>
                            ) : null}
                          </div>
                        </details>
                      ))}
                    </div>
                  </CardContent>
                )
              ) : sessionViewTotal === 0 ? (
                <CardContent>
                  <EmptyState
                    icon={Clock3}
                    title={
                      historyView === "week"
                        ? "No sessions logged this week"
                        : "No sessions logged today"
                    }
                    description="Switch views or start a focus session to begin tracking."
                  />
                </CardContent>
              ) : sessionHistory.length === 0 ? (
                <CardContent>
                  <EmptyState
                    icon={Clock3}
                    title="No sessions match these filters"
                    description="Adjust or clear the filters to bring recent sessions back into view."
                  />
                </CardContent>
              ) : (
                // `.data-table thead th` is `position: sticky` against its nearest
                // scrollport. Overflow on this wrapper would make the wrapper the
                // scrollport and trap the header, so overflow is container-gated:
                // only scroll when the table cannot fit its 50rem minimum width.
                <div className="@container">
                  <div className="@max-[800px]:overflow-x-auto">
                    <table className="data-table table-fixed max-[761px]:block min-[761px]:min-w-[50rem]">
                      <thead className="max-[761px]:hidden">
                        <tr>
                          <th scope="col" className="w-[35%]">
                            Task
                          </th>
                          <th scope="col" className="w-[21%]">
                            Project
                          </th>
                          <th scope="col" className="w-[23%]">
                            Date / Time
                          </th>
                          <th scope="col" className="w-[13%] text-right">
                            Duration
                          </th>
                          <th scope="col" className="w-[8%] text-right">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="max-[761px]:block">
                        {sessionDayGroups.map((group) => (
                          <Fragment key={group.date}>
                            <tr
                              data-session-day-divider={group.date}
                              className="max-[761px]:flex max-[761px]:w-full"
                            >
                              <td
                                colSpan={5}
                                className="border-b border-[var(--ega-divider)] px-[18px] py-2.5 max-[761px]:block max-[761px]:w-full"
                              >
                                <p className="glass-label">
                                  {formatDisplayDate(group.date, "compact", timezone)} ·{" "}
                                  {formatDisplayDuration(group.totalSeconds)}
                                </p>
                              </td>
                            </tr>
                            {group.rows.map((entry) => (
                              <tr
                                key={entry.id}
                                id={`session-${entry.id}`}
                                className="scroll-mt-24 max-[761px]:flex max-[761px]:flex-col max-[761px]:gap-2 max-[761px]:border-b max-[761px]:border-[var(--ega-divider)] max-[761px]:px-3.5 max-[761px]:py-3 max-[761px]:last:border-b-0"
                              >
                                <td className="max-[761px]:contents">
                                  <div className="row-main">
                                    <OverflowTitle
                                      title={entry.taskTitle}
                                      className="row-title min-w-0"
                                    />
                                    <span className="min-[761px]:hidden text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
                                      {entry.projectName} ·{" "}
                                      {formatDisplayDate(entry.startedAt, "compact", timezone)} ·{" "}
                                      {formatDisplayTimeRange(entry.startedAt, entry.endedAt, { timezone })}
                                    </span>
                                  </div>
                                </td>
                                <td className="max-[761px]:hidden">
                                  <OverflowTitle
                                    title={entry.projectName}
                                    className="block truncate text-[length:var(--text-meta-lg)] text-[color:var(--ega-text-secondary)]"
                                  />
                                </td>
                                <td className="max-[761px]:hidden whitespace-nowrap">
                                  <span className="tabular-nums text-[length:var(--text-meta-lg)] text-[color:var(--ega-text)]">
                                    {formatDisplayDate(entry.startedAt, "compact", timezone)}
                                  </span>
                                  <span className="ml-2 tabular-nums text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
                                    {formatDisplayTimeRange(entry.startedAt, entry.endedAt, { timezone })}
                                  </span>
                                </td>
                                <td className="numeric max-[761px]:hidden whitespace-nowrap text-right tabular-nums text-[length:var(--text-body)] font-semibold">
                                  {formatDisplayDuration(entry.durationSeconds, "second")}
                                </td>
                                <td className="max-[761px]:contents">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <form action={switchTimerAction} className="shrink-0">
                                      <input
                                        type="hidden"
                                        name="taskId"
                                        value={entry.taskId}
                                      />
                                      <input type="hidden" name="returnTo" value="/timer" />
                                      <Button
                                        type="submit"
                                        variant="muted"
                                        size="sm"
                                        aria-label={`Resume ${entry.taskTitle}`}
                                        title="Resume this task"
                                        className="h-7 w-7 !px-0 max-[761px]:h-10 max-[761px]:w-10"
                                      >
                                        <Play className="h-4 w-4" aria-hidden="true" />
                                      </Button>
                                    </form>
                                    {entry.endedAt ? (
                                      <SessionTimingEditor
                                        sessionId={entry.id}
                                        taskTitle={entry.taskTitle}
                                        projectName={entry.projectName}
                                        startedAt={entry.startedAt}
                                        endedAt={entry.endedAt}
                                        returnTo="/timer"
                                        action={updateSessionTimingAction}
                                      />
                                    ) : null}
                                    <DeleteSessionButton
                                      sessionId={entry.id}
                                      taskTitle={entry.taskTitle}
                                      returnTo="/timer"
                                      action={deleteTimerSessionAction}
                                    />
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </Card>
      </DashboardSection>
    </div>
  );
}
