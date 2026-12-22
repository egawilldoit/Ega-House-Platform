import { isIsoDate } from "@ega/domain/time-context";
import {
  DEFAULT_WORK_SCHEDULE,
  normalizeWorkSchedule,
  type WorkSchedule,
} from "@ega/domain/tracking";

/** Local browser settings for web tracking reminders. */
export const WEB_TRACKING_SETTINGS_STORAGE_KEY = "ega.web.tracking-settings.v1";

export type WebTrackingSettings = Readonly<{
  enabled: boolean;
  schedule: WorkSchedule;
  /** Owner-local YYYY-MM-DD the owner muted with "Not today". */
  mutedDate: string | null;
  notifications: boolean;
}>;

export const DEFAULT_WEB_TRACKING_SETTINGS: WebTrackingSettings = Object.freeze({
  enabled: true,
  schedule: DEFAULT_WORK_SCHEDULE,
  mutedDate: null,
  notifications: false,
});

/**
 * Restore stored tracking settings defensively. Missing, malformed or partial
 * values fall back per field, and the schedule is repaired by the shared domain
 * normalizer.
 */
export function parseWebTrackingSettings(raw: unknown): WebTrackingSettings {
  let value: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return DEFAULT_WEB_TRACKING_SETTINGS;
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return DEFAULT_WEB_TRACKING_SETTINGS;
    }
  }

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return DEFAULT_WEB_TRACKING_SETTINGS;
  }

  const record = value as Record<string, unknown>;
  const mutedDate =
    typeof record.mutedDate === "string" && isIsoDate(record.mutedDate)
      ? record.mutedDate
      : null;

  return {
    enabled:
      typeof record.enabled === "boolean"
        ? record.enabled
        : DEFAULT_WEB_TRACKING_SETTINGS.enabled,
    schedule: normalizeWorkSchedule(record.schedule),
    mutedDate,
    notifications: record.notifications === true,
  };
}

/** Normalize an already-parsed settings patch before persisting it. */
export function normalizeWebTrackingSettings(value: unknown): WebTrackingSettings {
  return parseWebTrackingSettings(value);
}

export function serializeWebTrackingSettings(settings: WebTrackingSettings): string {
  return JSON.stringify({
    enabled: settings.enabled,
    schedule: settings.schedule,
    mutedDate: settings.mutedDate,
    notifications: settings.notifications,
  });
}
