import { describe, expect, it } from "vitest";

import {
  formatSinceLastStop,
  getNoTimerBarVisibility,
  isNoTimerBarVisible,
  type NoTimerBarVisibilityInput,
} from "./bar";
import { DEFAULT_WEB_TRACKING_SETTINGS } from "./settings";

const base: NoTimerBarVisibilityInput = {
  settings: DEFAULT_WEB_TRACKING_SETTINGS,
  now: new Date("2026-12-22T10:00:00.000Z"),
  timezone: "UTC",
  pathname: "/tasks",
  hasActiveTimer: false,
};

describe("no-timer bar visibility", () => {
  it("shows inside work hours when no timer is running", () => {
    expect(getNoTimerBarVisibility(base)).toEqual({
      show: true,
      todayDate: "2026-12-22",
    });
    expect(isNoTimerBarVisible(base)).toBe(true);
  });

  it("hides when reminders are disabled", () => {
    expect(
      getNoTimerBarVisibility({
        ...base,
        settings: { ...base.settings, enabled: false },
      }),
    ).toEqual({ show: false, reason: "disabled" });
  });

  it("hides while a timer is active", () => {
    expect(
      getNoTimerBarVisibility({ ...base, hasActiveTimer: true }),
    ).toEqual({ show: false, reason: "active_timer" });
  });

  it("hides on the Timer page itself but not other workspace pages", () => {
    expect(getNoTimerBarVisibility({ ...base, pathname: "/timer" })).toEqual({
      show: false,
      reason: "timer_page",
    });
    expect(
      getNoTimerBarVisibility({ ...base, pathname: "/timer/export" }),
    ).toEqual({ show: false, reason: "timer_page" });
    expect(
      getNoTimerBarVisibility({ ...base, pathname: "/money" }).show,
    ).toBe(true);
  });

  it("hides outside work hours and on non-work days", () => {
    expect(
      getNoTimerBarVisibility({
        ...base,
        now: new Date("2026-12-22T08:59:00.000Z"),
      }),
    ).toEqual({ show: false, reason: "outside_work_hours" });
    expect(
      getNoTimerBarVisibility({
        ...base,
        now: new Date("2026-12-22T18:00:00.000Z"),
      }),
    ).toEqual({ show: false, reason: "outside_work_hours" });
    expect(
      getNoTimerBarVisibility({
        ...base,
        now: new Date("2026-12-26T10:00:00.000Z"),
      }),
    ).toEqual({ show: false, reason: "outside_work_hours" });
  });

  it("hides on a muted local date and returns the next day", () => {
    expect(
      getNoTimerBarVisibility({
        ...base,
        settings: { ...base.settings, mutedDate: "2026-12-22" },
      }),
    ).toEqual({ show: false, reason: "muted" });
    expect(
      getNoTimerBarVisibility({
        ...base,
        settings: { ...base.settings, mutedDate: "2026-12-21" },
      }).show,
    ).toBe(true);
  });

  it("uses the owner timezone for work hours and mute dates", () => {
    // 08:30 UTC is 09:30 in Europe/Paris (UTC+1 in December): inside work hours.
    expect(
      getNoTimerBarVisibility({
        ...base,
        timezone: "Europe/Paris",
        now: new Date("2026-12-22T08:30:00.000Z"),
        settings: { ...base.settings, mutedDate: "2026-12-22" },
      }),
    ).toEqual({ show: false, reason: "muted" });
    expect(
      getNoTimerBarVisibility({
        ...base,
        timezone: "Europe/Paris",
        now: new Date("2026-12-22T08:30:00.000Z"),
      }),
    ).toEqual({ show: true, todayDate: "2026-12-22" });
  });

  it("hides when the owner timezone is missing or invalid", () => {
    expect(getNoTimerBarVisibility({ ...base, timezone: null })).toEqual({
      show: false,
      reason: "missing_timezone",
    });
    expect(
      getNoTimerBarVisibility({ ...base, timezone: "Mars/Olympus" }),
    ).toEqual({ show: false, reason: "missing_timezone" });
  });
});

describe("formatSinceLastStop", () => {
  const now = new Date("2026-12-22T10:00:00.000Z");

  it("formats short, minute and hour durations", () => {
    expect(formatSinceLastStop("2026-12-22T09:59:30.000Z", now)).toBe("just now");
    expect(formatSinceLastStop("2026-12-22T09:48:00.000Z", now)).toBe(
      "12 min ago",
    );
    expect(formatSinceLastStop("2026-12-22T08:30:00.000Z", now)).toBe(
      "1h 30m ago",
    );
    expect(formatSinceLastStop("2026-12-22T08:00:00.000Z", now)).toBe("2h ago");
  });

  it("returns null when the last stop is unknown or invalid", () => {
    expect(formatSinceLastStop(null, now)).toBeNull();
    expect(formatSinceLastStop("not-a-date", now)).toBeNull();
  });
});
