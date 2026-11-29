import { isDateOnlyValue, shiftDateOnlyValue } from "@/lib/task-due-date";

/**
 * Relative due-date presets exposed by the task row quick actions.
 *
 * The client submits the preset only; the server action resolves it against the
 * owner's canonical local date from Time Context, so a browser in another
 * timezone can never choose a different calendar day than Today/Timer.
 */
export const TASK_QUICK_RESCHEDULE_PRESETS = ["today", "tomorrow", "next_week"] as const;

export type TaskQuickReschedulePreset = (typeof TASK_QUICK_RESCHEDULE_PRESETS)[number];

export const TASK_QUICK_RESCHEDULE_OPTIONS: Array<{
  id: TaskQuickReschedulePreset;
  label: string;
}> = [
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "next_week", label: "+1w" },
];

const PRESET_OFFSET_DAYS: Record<TaskQuickReschedulePreset, number> = {
  today: 0,
  tomorrow: 1,
  next_week: 7,
};

export function isTaskQuickReschedulePreset(
  value: string,
): value is TaskQuickReschedulePreset {
  return (TASK_QUICK_RESCHEDULE_PRESETS as readonly string[]).includes(value);
}

/**
 * Resolve a preset to a `YYYY-MM-DD` due date against the owner's local date.
 *
 * Date-only arithmetic is offset in UTC by the canonical domain helper, so DST
 * transitions cannot shift the calendar day. Returns `null` for an invalid
 * owner date or preset rather than guessing.
 */
export function resolveTaskQuickRescheduleDate(
  ownerLocalDate: string,
  preset: string,
): string | null {
  const localDate = ownerLocalDate.trim();
  if (!isDateOnlyValue(localDate)) return null;
  if (!isTaskQuickReschedulePreset(preset)) return null;
  return shiftDateOnlyValue(localDate, PRESET_OFFSET_DAYS[preset]);
}
