import { describe, expect, it } from "vitest";

import {
  TASK_QUICK_RESCHEDULE_OPTIONS,
  isTaskQuickReschedulePreset,
  resolveTaskQuickRescheduleDate,
} from "./task-quick-reschedule";

/** Owner-local calendar date for a fixed instant in a fixed timezone. */
function ownerLocalDateFor(isoInstant: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(isoInstant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

describe("task quick reschedule", () => {
  it("maps each preset to the documented calendar offset", () => {
    expect(resolveTaskQuickRescheduleDate("2026-05-01", "today")).toBe("2026-05-01");
    expect(resolveTaskQuickRescheduleDate("2026-05-01", "tomorrow")).toBe("2026-05-02");
    expect(resolveTaskQuickRescheduleDate("2026-05-01", "next_week")).toBe("2026-05-08");
  });

  it("crosses month, year and DST boundaries without shifting the day", () => {
    expect(resolveTaskQuickRescheduleDate("2026-01-31", "tomorrow")).toBe("2026-02-01");
    expect(resolveTaskQuickRescheduleDate("2026-12-31", "tomorrow")).toBe("2027-01-01");
    // US DST starts on 2026-03-08; date-only arithmetic must stay on the day.
    expect(resolveTaskQuickRescheduleDate("2026-03-08", "tomorrow")).toBe("2026-03-09");
  });

  it("follows the owner timezone for a fixed instant instead of the device calendar", () => {
    const instant = "2026-04-30T20:00:00.000Z";

    const utcDate = ownerLocalDateFor(instant, "UTC");
    const tokyoDate = ownerLocalDateFor(instant, "Asia/Tokyo");
    expect(utcDate).toBe("2026-04-30");
    expect(tokyoDate).toBe("2026-05-01");

    expect(resolveTaskQuickRescheduleDate(utcDate, "tomorrow")).toBe("2026-05-01");
    expect(resolveTaskQuickRescheduleDate(tokyoDate, "tomorrow")).toBe("2026-05-02");
  });

  it("rejects unknown presets and invalid owner dates", () => {
    expect(isTaskQuickReschedulePreset("tomorrow")).toBe(true);
    expect(isTaskQuickReschedulePreset("later")).toBe(false);
    expect(resolveTaskQuickRescheduleDate("2026-05-01", "later")).toBeNull();
    expect(resolveTaskQuickRescheduleDate("2026-02-30", "today")).toBeNull();
    expect(resolveTaskQuickRescheduleDate("", "today")).toBeNull();
  });

  it("publishes the menu presets with their visible labels", () => {
    expect(TASK_QUICK_RESCHEDULE_OPTIONS).toEqual([
      { id: "today", label: "Today" },
      { id: "tomorrow", label: "Tomorrow" },
      { id: "next_week", label: "+1w" },
    ]);
  });
});
