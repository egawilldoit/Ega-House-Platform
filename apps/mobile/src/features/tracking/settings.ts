import AsyncStorage from "@react-native-async-storage/async-storage";
import { normalizeWorkSchedule } from "@ega/domain/tracking";

import { patchTrackingSettings, type TrackingSettings } from "./settingsPatch";

export type { TrackingSettings };
export { isValidWorkHours, toggleWorkWeekday } from "./settingsPatch";
export { patchTrackingSettings };

export const TRACKING_SETTINGS_KEY = "ega.mobile.tracking-settings.v1";

export async function getTrackingSettings(): Promise<TrackingSettings> {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse((await AsyncStorage.getItem(TRACKING_SETTINGS_KEY)) ?? "{}");
    if (typeof parsed === "object" && parsed !== null) raw = parsed as Record<string, unknown>;
  } catch {
    // Unreadable settings are equivalent to defaults.
  }
  return {
    enabled: raw.enabled !== false,
    schedule: normalizeWorkSchedule(raw.schedule),
    mutedDate: typeof raw.mutedDate === "string" ? raw.mutedDate : null,
  };
}

export async function updateTrackingSettings(
  patch: Partial<TrackingSettings>,
): Promise<TrackingSettings> {
  const next = patchTrackingSettings(await getTrackingSettings(), patch);
  await AsyncStorage.setItem(TRACKING_SETTINGS_KEY, JSON.stringify(next));
  return next;
}

export function getDeviceTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
