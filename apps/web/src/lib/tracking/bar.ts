import { getLocalDateInTimezone, isValidIANATimeZone } from "@ega/domain/time-context";
import { isWithinWorkHours } from "@ega/domain/tracking";

import type { WebTrackingSettings } from "./settings";

export type NoTimerBarVisibilityInput = Readonly<{
  settings: WebTrackingSettings;
  now: Date;
  timezone: string | null | undefined;
  pathname: string | null | undefined;
  hasActiveTimer: boolean;
}>;

export type NoTimerBarVisibility =
  | Readonly<{
      show: false;
      reason:
        | "disabled"
        | "active_timer"
        | "timer_page"
        | "missing_timezone"
        | "invalid_time"
        | "muted"
        | "outside_work_hours";
    }>
  | Readonly<{ show: true; todayDate: string }>;

export function isTimerPagePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const path = pathname.split(/[?#]/, 1)[0] ?? "";
  return path === "/timer" || path.startsWith("/timer/");
}

/** Pure visibility rules for the global "No timer running" bar. */
export function getNoTimerBarVisibility(
  input: NoTimerBarVisibilityInput,
): NoTimerBarVisibility {
  if (!input.settings.enabled) {
    return { show: false, reason: "disabled" };
  }
  if (input.hasActiveTimer) {
    return { show: false, reason: "active_timer" };
  }
  if (isTimerPagePath(input.pathname)) {
    return { show: false, reason: "timer_page" };
  }
  if (!input.timezone || !isValidIANATimeZone(input.timezone)) {
    return { show: false, reason: "missing_timezone" };
  }
  if (!(input.now instanceof Date) || !Number.isFinite(input.now.getTime())) {
    return { show: false, reason: "invalid_time" };
  }

  let todayDate: string;
  try {
    todayDate = getLocalDateInTimezone(input.now, input.timezone);
  } catch {
    return { show: false, reason: "missing_timezone" };
  }

  if (input.settings.mutedDate === todayDate) {
    return { show: false, reason: "muted" };
  }

  let withinHours = false;
  try {
    withinHours = isWithinWorkHours(input.now, input.timezone, input.settings.schedule);
  } catch {
    withinHours = false;
  }
  if (!withinHours) {
    return { show: false, reason: "outside_work_hours" };
  }

  return { show: true, todayDate };
}

export function isNoTimerBarVisible(input: NoTimerBarVisibilityInput): boolean {
  return getNoTimerBarVisibility(input).show;
}

/** Short relative label for a known last-stop instant, or null when unknown. */
export function formatSinceLastStop(
  lastStoppedAt: string | null | undefined,
  now: Date,
): string | null {
  if (!lastStoppedAt) return null;
  const stoppedMs = Date.parse(lastStoppedAt);
  const nowMs = now.getTime();
  if (!Number.isFinite(stoppedMs) || !Number.isFinite(nowMs)) return null;
  const elapsedMs = Math.max(0, nowMs - stoppedMs);
  if (elapsedMs < 60_000) return "just now";
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder > 0 ? `${hours}h ${remainder}m ago` : `${hours}h ago`;
}
