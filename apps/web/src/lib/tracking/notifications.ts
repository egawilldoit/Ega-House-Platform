import { getLocalDateInTimezone, isValidIANATimeZone } from "@ega/domain/time-context";
import {
  getWorkWindow,
  isWithinWorkHours,
} from "@ega/domain/tracking";

import type { WebTrackingSettings } from "./settings";

/** Fixed notification tag so browser notifications replace rather than stack. */
export const TRACKING_NOTIFICATION_TAG = "ega-tracking-reminder";
/** Fixed localStorage timestamp key shared by every workspace tab. */
export const TRACKING_NOTIFICATION_TIMESTAMP_KEY =
  "ega.web.tracking-last-notification.v1";
export const TRACKING_NOTIFICATION_PATH = "/timer";

export type TrackingNotificationKind = "idle" | "long_session";

export type DueTrackingNotification = Readonly<{
  kind: TrackingNotificationKind;
  /** Scheduled slot instant in epoch ms; also the dedupe timestamp written. */
  slotMs: number;
  slotIso: string;
  tag: string;
  title: string;
  body: string;
}>;

export type KeyValueStorage = Pick<Storage, "getItem" | "setItem">;

export function getDueTrackingNotification(input: Readonly<{
  now: Date;
  settings: WebTrackingSettings;
  timezone: string | null | undefined;
  activeStartedAt: string | null;
  activeTaskTitle?: string | null;
  lastStoppedAt: string | null;
  lastNotifiedMs?: number | null;
}>): DueTrackingNotification | null {
  const { settings } = input;
  if (!settings.enabled || !settings.notifications) return null;
  if (!input.timezone || !isValidIANATimeZone(input.timezone)) return null;
  const nowMs = input.now.getTime();
  if (!Number.isFinite(nowMs)) return null;

  if (!isWithinWorkHours(input.now, input.timezone, settings.schedule)) {
    return null;
  }
  const today = getLocalDateInTimezone(input.now, input.timezone);
  if (settings.mutedDate === today) return null;

  const window = getWorkWindow(today, input.timezone, settings.schedule);
  if (!window) return null;
  const workStartMs = Date.parse(window.startIso);
  const workEndMs = Date.parse(window.endIso);
  if (!Number.isFinite(workStartMs) || !Number.isFinite(workEndMs)) return null;

  const lastNotifiedMs =
    typeof input.lastNotifiedMs === "number" && Number.isFinite(input.lastNotifiedMs)
      ? input.lastNotifiedMs
      : Number.NEGATIVE_INFINITY;

  if (input.activeStartedAt !== null && input.activeStartedAt !== undefined) {
    const activeMs = Date.parse(input.activeStartedAt);
    if (!Number.isFinite(activeMs)) return null;
    const step = settings.schedule.longSessionMinutes * 60_000;
    if (nowMs - activeMs < step) return null;
    const milestone = Math.floor((nowMs - activeMs) / step);
    const slotMs = activeMs + milestone * step;
    if (lastNotifiedMs >= slotMs) return null;
    const taskTitle = input.activeTaskTitle?.trim() || "your task";
    const minutesRunning = Math.max(1, Math.round((nowMs - activeMs) / 60_000));
    return {
      kind: "long_session",
      slotMs,
      slotIso: new Date(slotMs).toISOString(),
      tag: TRACKING_NOTIFICATION_TAG,
      title: "Still working?",
      body: `Your timer for ${taskTitle} has been running for ${formatMinutes(
        minutesRunning,
      )}. Stop it or keep going?`,
    };
  }

  const stoppedMs = input.lastStoppedAt ? Date.parse(input.lastStoppedAt) : Number.NaN;
  const baseMs = Number.isFinite(stoppedMs)
    ? Math.max(workStartMs, stoppedMs)
    : workStartMs;
  const step = settings.schedule.nudgeMinutes * 60_000;
  if (nowMs - baseMs < step) return null;
  const slotMs = baseMs + Math.floor((nowMs - baseMs) / step) * step;
  if (slotMs >= workEndMs) return null;
  if (lastNotifiedMs >= slotMs) return null;

  return {
    kind: "idle",
    slotMs,
    slotIso: new Date(slotMs).toISOString(),
    tag: TRACKING_NOTIFICATION_TAG,
    title: "No timer running",
    body: "Start a timer so your work is recorded.",
  };
}

function formatMinutes(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  if (hours === 0) return `${minutes}m`;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

export function shouldNotifyForSlot(
  lastNotifiedMs: number | null | undefined,
  slotMs: number,
): boolean {
  return !(
    typeof lastNotifiedMs === "number" &&
    Number.isFinite(lastNotifiedMs) &&
    lastNotifiedMs >= slotMs
  );
}

function defaultStorage(): KeyValueStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readLastTrackingNotificationMs(
  storage: KeyValueStorage | null = defaultStorage(),
): number | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(TRACKING_NOTIFICATION_TIMESTAMP_KEY);
    if (!raw) return null;
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Claim a scheduled notification slot in shared localStorage. Returns false
 * when another tab already claimed this slot (or a newer one).
 */
export function claimTrackingNotificationSlot(
  slotMs: number,
  storage: KeyValueStorage | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  const lastNotifiedMs = readLastTrackingNotificationMs(storage);
  if (!shouldNotifyForSlot(lastNotifiedMs, slotMs)) return false;
  try {
    storage.setItem(
      TRACKING_NOTIFICATION_TIMESTAMP_KEY,
      new Date(slotMs).toISOString(),
    );
  } catch {
    return false;
  }
  return true;
}
