import AsyncStorage from "@react-native-async-storage/async-storage";
import { normalizeWorkSchedule, type WorkSchedule } from "@ega/domain/tracking";

export const TRACKING_SETTINGS_KEY = "ega.mobile.tracking-settings.v1";

export type TrackingSettings = {
  enabled: boolean;
  schedule: WorkSchedule;
  /** Local date (YYYY-MM-DD) muted with "Not working today". */
  mutedDate: string | null;
};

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
  const next = { ...(await getTrackingSettings()), ...patch };
  await AsyncStorage.setItem(TRACKING_SETTINGS_KEY, JSON.stringify(next));
  return next;
}

export function getDeviceTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
