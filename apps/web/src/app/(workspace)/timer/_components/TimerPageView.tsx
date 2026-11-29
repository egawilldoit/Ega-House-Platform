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
import { Metric } from "@/components/ui/metric";
import { OverflowTitle } from "@/components/ui/overflow-title";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import {
  formatDisplayCount,
  formatDisplayDate,
  formatDisplayDuration,
  formatDisplayPercent,
  formatDisplayTimeRange,
} from "@/lib/presentation-format";
import {
  deleteTimerSessionAction,
  resolveSessionConflictAction,
  startTimerAction,
  switchTimerAction,
  updateSessionTimingAction,
} from "../actions";
import { groupTimerSessionsByLocalDay } from "../_lib/session-history";
import {
  getTimerStartEmptyStateCopy,
  getTimerStartTaskOptions,
  rankTimerTaskOptions,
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

export function TimerPageView({ model }: { model: TimerPageModel }) {
  const timezone = model.timezone ?? undefined;
  const groupTimezone = model.timezone ?? "UTC";
  const {
    stoppedTaskId,
    stoppedSessionId,
    ownerUserId,
    tasks,
    openSessions,
    todayTaskBreakdown,
    todayTotalDurationSeconds,
    weekTotalSeconds,
    sevenDayAvgSeconds,
    sessionHistory,
    sessionHistoryTotal,
    sessionFilters,
    sessionProjectOptions,
    activeSession,
    activeHandoffNote,
    continueCandidate,
    taskTotalDurations,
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
  const taskComboboxOptions = rankTimerTaskOptions(tasks, {
    recentTaskIds: sessionHistory.map((session) => session.taskId),
    trackedSecondsById: taskTotalDurations,
  });
  const sessionControlEmptyStateCopy = getTimerStartEmptyStateCopy(tasks.length);
  const stoppedTaskTitle = tasks.find((task) => task.id === stoppedTaskId)?.title ?? "this task";
  const showStoppedTaskPrompt = Boolean(!activeSession && stoppedTaskId);
  const sessionDayGroups = groupTimerSessionsByLocalDay(sessionHistory, groupTimezone);
  const taskTrackedTotalSeconds = activeSession
    ? taskTotalDurations[activeSession.task_id]
    : undefined;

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
              taskTrackedTotalSeconds={taskTrackedTotalSeconds}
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
                  <TaskCombobox
                    options={taskComboboxOptions}
                    emptyStateCopy={sessionControlEmptyStateCopy}
                    hasSessionConflict={hasSessionConflict}
                  />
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
                          {formatDisplayDuration(row.durationSeconds)} ·{" "}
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
                    </div>
                  );
                })}
              </div>
            </CardContent>
          )}
        </Card>
      </DashboardSection>

      <DashboardSection
        id="recent-sessions"
        title="Recent sessions"
        description="Review recent sessions or correct their timing."
      >
        <Card>
          {sessionHistoryTotal === 0 ? (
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
                range={sessionFilters.range}
                projects={sessionProjectOptions}
              />
              {sessionHistory.length === 0 ? (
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
