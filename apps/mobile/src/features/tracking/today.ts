import type { TimerSessionItem } from "@ega/contracts/mobile";
import {
  findUntrackedGaps,
  getTrackingDay,
  getWorkWindow,
  type WorkSchedule,
} from "@ega/domain/tracking";
import { getLocalWallTimeParts } from "@ega/domain/time-context";

import { formatDurationMinutes } from "./logSession";

export type TodaySessionView = {
  id: string;
  taskId: string;
  taskTitle: string;
  projectName: string | null;
  startLabel: string;
  endLabel: string;
  durationMinutes: number;
  durationLabel: string;
  running: boolean;
};

export type TodayGapView = {
  key: string;
  startIso: string;
  endIso: string;
  startLabel: string;
  endLabel: string;
  label: string;
  minutes: number;
  durationLabel: string;
};

export type TodayTrackingView = {
  date: string;
  dayStartIso: string;
  dayEndIso: string;
  isWorkDay: boolean;
  sessions: TodaySessionView[];
  gaps: TodayGapView[];
  totalMinutes: number;
};

function localTimeLabel(iso: string, timezone: string): string {
  return getLocalWallTimeParts(iso, timezone)?.time ?? "—";
}

/** Pure view model for the Timer screen's Today section and gap suggestions. */
export function buildTodayTrackingView(input: {
  now: Date;
  timezone: string;
  schedule: WorkSchedule;
  sessions: readonly TimerSessionItem[];
  mutedDate?: string | null;
}): TodayTrackingView {
  const day = getTrackingDay(input.now, input.timezone);
  const nowMs = input.now.getTime();
  const dayStartMs = Date.parse(day.startIso);
  const dayEndMs = Date.parse(day.endIso);
  const sortedSessions = [...input.sessions].sort((left, right) =>
    left.startedAt.localeCompare(right.startedAt),
  );

  const sessionViews: TodaySessionView[] = sortedSessions.map((session) => {
    const startMs = Date.parse(session.startedAt);
    const endMs = session.endedAt === null ? nowMs : Date.parse(session.endedAt);
    const clippedStartMs = Math.max(startMs, dayStartMs);
    const clippedEndMs = Math.min(endMs, nowMs, dayEndMs);
    const minutes =
      Number.isFinite(clippedStartMs) && Number.isFinite(clippedEndMs)
        ? Math.max(0, Math.floor((clippedEndMs - clippedStartMs) / 60_000))
        : 0;
    return {
      id: session.id,
      taskId: session.taskId,
      taskTitle: session.taskTitle,
      projectName: session.projectName,
      startLabel: localTimeLabel(session.startedAt, input.timezone),
      endLabel:
        session.endedAt === null ? "Now" : localTimeLabel(session.endedAt, input.timezone),
      durationMinutes: minutes,
      durationLabel: formatDurationMinutes(minutes),
      running: session.endedAt === null,
    };
  });

  const muted = input.mutedDate === day.date;
  const workWindow = muted ? null : getWorkWindow(day.date, input.timezone, input.schedule);
  const gaps: TodayGapView[] = workWindow
    ? findUntrackedGaps({
        window: workWindow,
        sessions: sortedSessions.map((session) => ({
          startedAt: session.startedAt,
          endedAt: session.endedAt,
        })),
        now: input.now,
        minGapMinutes: 15,
      }).map((gap) => {
        const startLabel = localTimeLabel(gap.startIso, input.timezone);
        const endLabel = localTimeLabel(gap.endIso, input.timezone);
        return {
          key: `${gap.startIso}|${gap.endIso}`,
          startIso: gap.startIso,
          endIso: gap.endIso,
          startLabel,
          endLabel,
          label: `${startLabel}–${endLabel}`,
          minutes: gap.minutes,
          durationLabel: formatDurationMinutes(gap.minutes),
        };
      })
    : [];

  return {
    date: day.date,
    dayStartIso: day.startIso,
    dayEndIso: day.endIso,
    isWorkDay: workWindow !== null,
    sessions: sessionViews,
    gaps,
    totalMinutes: sessionViews.reduce((sum, session) => sum + session.durationMinutes, 0),
  };
}
