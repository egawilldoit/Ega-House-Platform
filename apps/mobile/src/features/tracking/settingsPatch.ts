import { normalizeWorkSchedule, type WorkSchedule } from "@ega/domain/tracking";

export type TrackingSettings = {
  enabled: boolean;
  schedule: WorkSchedule;
  /** Local date (YYYY-MM-DD) muted with "Not working today". */
  mutedDate: string | null;
};

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Merge a settings patch and normalize the schedule so bad values fall back safely. */
export function patchTrackingSettings(
  current: TrackingSettings,
  patch: Partial<TrackingSettings>,
): TrackingSettings {
  return {
    enabled: patch.enabled ?? current.enabled,
    schedule: normalizeWorkSchedule(patch.schedule ?? current.schedule),
    mutedDate: patch.mutedDate === undefined ? current.mutedDate : patch.mutedDate,
  };
}

/** Toggle one ISO weekday (1 = Monday … 7 = Sunday) in the work schedule. */
export function toggleWorkWeekday(schedule: WorkSchedule, weekday: number): WorkSchedule {
  const hasDay = schedule.weekdays.includes(weekday);
  const weekdays = hasDay
    ? schedule.weekdays.filter((day) => day !== weekday)
    : [...schedule.weekdays, weekday];
  return normalizeWorkSchedule({ ...schedule, weekdays });
}

/** Local 24-hour HH:MM start/end with end after start. */
export function isValidWorkHours(start: string, end: string): boolean {
  const from = start.trim();
  const to = end.trim();
  return CLOCK.test(from) && CLOCK.test(to) && from < to;
}
