import { describe, expect, it } from "vitest";

import {
  DEFAULT_WEB_TRACKING_SETTINGS,
  WEB_TRACKING_SETTINGS_STORAGE_KEY,
  parseWebTrackingSettings,
  serializeWebTrackingSettings,
} from "./settings";

describe("web tracking settings", () => {
  it("uses a versioned localStorage key and safe defaults", () => {
    expect(WEB_TRACKING_SETTINGS_STORAGE_KEY).toBe(
      "ega.web.tracking-settings.v1",
    );
    expect(parseWebTrackingSettings(null)).toEqual(
      DEFAULT_WEB_TRACKING_SETTINGS,
    );
    expect(parseWebTrackingSettings("")).toEqual(DEFAULT_WEB_TRACKING_SETTINGS);
    expect(parseWebTrackingSettings("{not json")).toEqual(
      DEFAULT_WEB_TRACKING_SETTINGS,
    );
    expect(parseWebTrackingSettings("[]")).toEqual(DEFAULT_WEB_TRACKING_SETTINGS);
    expect(DEFAULT_WEB_TRACKING_SETTINGS.enabled).toBe(true);
    expect(DEFAULT_WEB_TRACKING_SETTINGS.notifications).toBe(false);
    expect(DEFAULT_WEB_TRACKING_SETTINGS.mutedDate).toBeNull();
    expect(DEFAULT_WEB_TRACKING_SETTINGS.schedule.start).toBe("09:00");
    expect(DEFAULT_WEB_TRACKING_SETTINGS.schedule.end).toBe("18:00");
  });

  it("keeps valid fields and repairs invalid schedule parts defensively", () => {
    const parsed = parseWebTrackingSettings(
      JSON.stringify({
        enabled: false,
        schedule: {
          weekdays: [5, 1, 1, 9],
          start: "20:00",
          end: "08:00",
          nudgeMinutes: 5,
          longSessionMinutes: 90,
        },
        mutedDate: "2026-12-22",
        notifications: true,
      }),
    );

    expect(parsed.enabled).toBe(false);
    expect(parsed.notifications).toBe(true);
    expect(parsed.mutedDate).toBe("2026-12-22");
    expect(parsed.schedule.weekdays).toEqual([1, 5]);
    expect(parsed.schedule.start).toBe("09:00");
    expect(parsed.schedule.end).toBe("18:00");
    expect(parsed.schedule.nudgeMinutes).toBe(45);
    expect(parsed.schedule.longSessionMinutes).toBe(90);
  });

  it("rejects wrong primitive types and impossible dates", () => {
    const parsed = parseWebTrackingSettings({
      enabled: "yes",
      schedule: {
        weekdays: ["1", 2, 2, 8],
        start: "09:30",
        end: "17:15",
        nudgeMinutes: 30,
        longSessionMinutes: 180,
      },
      mutedDate: "2026-02-30",
      notifications: "true",
    });

    expect(parsed.enabled).toBe(true);
    expect(parsed.notifications).toBe(false);
    expect(parsed.mutedDate).toBeNull();
    expect(parsed.schedule).toEqual({
      weekdays: [2],
      start: "09:30",
      end: "17:15",
      nudgeMinutes: 30,
      longSessionMinutes: 180,
    });
  });

  it("round-trips through serialization", () => {
    const value = parseWebTrackingSettings({
      enabled: false,
      schedule: {
        weekdays: [2, 4],
        start: "10:00",
        end: "16:00",
        nudgeMinutes: 60,
        longSessionMinutes: 240,
      },
      mutedDate: "2026-12-22",
      notifications: true,
    });
    expect(parseWebTrackingSettings(serializeWebTrackingSettings(value))).toEqual(
      value,
    );
  });
});
