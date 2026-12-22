"use client";

import { ManualSessionDialog, type CreateManualSessionAction, type ManualSessionTaskOption } from "@/components/timer/manual-session-dialog";
import { Card, CardContent } from "@/components/ui/card";
import { DashboardSection } from "@/components/ui/dashboard-section";
import { formatDisplayDuration, formatDisplayTimeRange } from "@/lib/presentation-format";
import { useTrackingClock } from "@/lib/tracking/use-tracking-clock";
import { useWebTrackingSettings } from "@/lib/tracking/use-web-tracking-settings";
import { getUntrackedTodayState } from "@/lib/tracking/untracked";

export type UntrackedTodaySectionProps = {
  timezone: string | null;
  /** Server clock used for the SSR/first-paint calculation. */
  nowIso: string | null;
  /** All sessions overlapping the owner-local day, including any running one. */
  sessions: readonly { startedAt: string; endedAt: string | null }[];
  tasks: readonly ManualSessionTaskOption[];
  action: CreateManualSessionAction;
};

/**
 * Today's untracked work-hour gaps. Work hours come from the owner's browser
 * settings; sessions come from the server Timer model rather than the filtered
 * history view.
 */
export function UntrackedTodaySection({
  timezone,
  nowIso,
  sessions,
  tasks,
  action,
}: UntrackedTodaySectionProps) {
  const settings = useWebTrackingSettings();
  const clockMs = useTrackingClock();
  const now =
    clockMs > 0
      ? new Date(clockMs)
      : nowIso
        ? new Date(nowIso)
        : null;
  if (!now || !Number.isFinite(now.getTime())) {
    return null;
  }

  const state = getUntrackedTodayState({
    now,
    timezone,
    schedule: settings.schedule,
    sessions,
  });
  if (!state.visible) {
    return null;
  }

  return (
    <DashboardSection
      id="untracked-today"
      title="Untracked today"
      description="Open time inside today's work hours with no timer running."
    >
      <Card>
        {state.gaps.length === 0 ? (
          <CardContent>
            <p className="text-[length:var(--text-meta-lg)] text-[color:var(--ega-text-secondary)]">
              No untracked time in today&apos;s work hours.
            </p>
          </CardContent>
        ) : (
          <CardContent>
            <ul className="flex flex-col divide-y divide-[var(--ega-divider)]">
              {state.gaps.map((gap) => {
                const rangeLabel = formatDisplayTimeRange(
                  gap.startIso,
                  gap.endIso,
                  { timezone: timezone ?? undefined },
                );
                return (
                  <li
                    key={gap.startIso}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <span className="tabular-nums text-[length:var(--text-body)] text-[color:var(--ega-text)]">
                        {rangeLabel}
                      </span>
                      <span className="tabular-nums text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
                        {formatDisplayDuration(gap.minutes * 60)}
                      </span>
                    </div>
                    <ManualSessionDialog
                      tasks={tasks}
                      todayDate={state.date}
                      action={action}
                      prefill={{
                        date: gap.date,
                        startTime: gap.startTime,
                        endTime: gap.endTime,
                      }}
                      triggerLabel="Add"
                      triggerAriaLabel={`Add untracked time ${rangeLabel}`}
                      triggerTitle="Log this untracked time"
                      triggerClassName="flex h-8 items-center px-3 text-sm"
                    />
                  </li>
                );
              })}
            </ul>
          </CardContent>
        )}
      </Card>
    </DashboardSection>
  );
}
