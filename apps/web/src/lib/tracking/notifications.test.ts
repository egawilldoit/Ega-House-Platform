import { describe, expect, it } from "vitest";

import {
  TRACKING_NOTIFICATION_TAG,
  TRACKING_NOTIFICATION_TIMESTAMP_KEY,
  claimTrackingNotificationSlot,
  getDueTrackingNotification,
  readLastTrackingNotificationMs,
  type KeyValueStorage,
} from "./notifications";
import { DEFAULT_WEB_TRACKING_SETTINGS } from "./settings";

const settings = {
  ...DEFAULT_WEB_TRACKING_SETTINGS,
  notifications: true,
};

const base = {
  now: new Date("2026-12-22T10:00:00.000Z"),
  settings,
  timezone: "UTC",
  activeStartedAt: null,
  activeTaskTitle: null,
  lastStoppedAt: null,
  lastNotifiedMs: null,
};

function fakeStorage(): KeyValueStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
  };
}

describe("tracking notification schedule", () => {
  it("requires opt-in notifications, enabled reminders and work hours", () => {
    expect(
      getDueTrackingNotification({
        ...base,
        settings: { ...settings, notifications: false },
      }),
    ).toBeNull();
    expect(
      getDueTrackingNotification({
        ...base,
        settings: { ...settings, enabled: false },
      }),
    ).toBeNull();
    expect(
      getDueTrackingNotification({
        ...base,
        now: new Date("2026-12-22T08:30:00.000Z"),
      }),
    ).toBeNull();
    expect(
      getDueTrackingNotification({
        ...base,
        now: new Date("2026-12-26T10:00:00.000Z"),
      }),
    ).toBeNull();
    expect(
      getDueTrackingNotification({
        ...base,
        settings: { ...settings, mutedDate: "2026-12-22" },
      }),
    ).toBeNull();
    expect(
      getDueTrackingNotification({
        ...base,
        activeStartedAt: "not-a-date",
      }),
    ).toBeNull();
  });

  it("nudges every nudgeMinutes counted from the work-day start", () => {
    expect(
      getDueTrackingNotification({
        ...base,
        now: new Date("2026-12-22T09:44:00.000Z"),
      }),
    ).toBeNull();

    const due = getDueTrackingNotification({
      ...base,
      now: new Date("2026-12-22T09:45:00.000Z"),
    });
    expect(due).toMatchObject({
      kind: "idle",
      slotIso: "2026-12-22T09:45:00.000Z",
      tag: TRACKING_NOTIFICATION_TAG,
      title: "No timer running",
    });
  });

  it("nudges from the last stop and advances without drifting", () => {
    expect(
      getDueTrackingNotification({
        ...base,
        now: new Date("2026-12-22T10:44:00.000Z"),
        lastStoppedAt: "2026-12-22T10:00:00.000Z",
      }),
    ).toBeNull();

    const due = getDueTrackingNotification({
      ...base,
      now: new Date("2026-12-22T10:50:00.000Z"),
      lastStoppedAt: "2026-12-22T10:00:00.000Z",
    });
    expect(due).toMatchObject({
      kind: "idle",
      slotIso: "2026-12-22T10:45:00.000Z",
    });

    expect(
      getDueTrackingNotification({
        ...base,
        now: new Date("2026-12-22T10:50:00.000Z"),
        lastStoppedAt: "2026-12-22T10:00:00.000Z",
        lastNotifiedMs: Date.parse("2026-12-22T10:45:00.000Z"),
      }),
    ).toBeNull();

    const next = getDueTrackingNotification({
      ...base,
      now: new Date("2026-12-22T11:35:00.000Z"),
      lastStoppedAt: "2026-12-22T10:00:00.000Z",
      lastNotifiedMs: Date.parse("2026-12-22T10:45:00.000Z"),
    });
    expect(next?.slotIso).toBe("2026-12-22T11:30:00.000Z");
  });

  it("counts from the work-day start when the last stop was before work", () => {
    const due = getDueTrackingNotification({
      ...base,
      now: new Date("2026-12-22T09:45:00.000Z"),
      lastStoppedAt: "2026-12-22T07:00:00.000Z",
    });
    expect(due?.kind).toBe("idle");
    expect(due?.slotIso).toBe("2026-12-22T09:45:00.000Z");
  });

  it("asks Still working? when a session exceeds longSessionMinutes", () => {
    expect(
      getDueTrackingNotification({
        ...base,
        now: new Date("2026-12-22T10:59:00.000Z"),
        activeStartedAt: "2026-12-22T09:00:00.000Z",
        activeTaskTitle: "Deep work",
      }),
    ).toBeNull();

    const due = getDueTrackingNotification({
      ...base,
      now: new Date("2026-12-22T11:00:00.000Z"),
      activeStartedAt: "2026-12-22T09:00:00.000Z",
      activeTaskTitle: "Deep work",
    });
    expect(due).toMatchObject({
      kind: "long_session",
      slotIso: "2026-12-22T11:00:00.000Z",
      tag: TRACKING_NOTIFICATION_TAG,
      title: "Still working?",
    });
    expect(due?.body).toContain("Deep work");

    expect(
      getDueTrackingNotification({
        ...base,
        now: new Date("2026-12-22T11:05:00.000Z"),
        activeStartedAt: "2026-12-22T09:00:00.000Z",
        activeTaskTitle: "Deep work",
        lastNotifiedMs: Date.parse("2026-12-22T11:00:00.000Z"),
      }),
    ).toBeNull();

    const next = getDueTrackingNotification({
      ...base,
      now: new Date("2026-12-22T13:00:00.000Z"),
      activeStartedAt: "2026-12-22T09:00:00.000Z",
      activeTaskTitle: "Deep work",
      lastNotifiedMs: Date.parse("2026-12-22T11:00:00.000Z"),
    });
    expect(next?.slotIso).toBe("2026-12-22T13:00:00.000Z");
  });
});

describe("cross-tab notification dedupe", () => {
  it("claims each scheduled slot once using the shared localStorage timestamp", () => {
    const storage = fakeStorage();
    const slot = Date.parse("2026-12-22T10:45:00.000Z");

    expect(readLastTrackingNotificationMs(storage)).toBeNull();
    expect(claimTrackingNotificationSlot(slot, storage)).toBe(true);
    expect(readLastTrackingNotificationMs(storage)).toBe(slot);
    expect(storage.values.get(TRACKING_NOTIFICATION_TIMESTAMP_KEY)).toBe(
      "2026-12-22T10:45:00.000Z",
    );

    // Another tab checking the same or an older slot must not duplicate.
    expect(claimTrackingNotificationSlot(slot, storage)).toBe(false);
    expect(claimTrackingNotificationSlot(slot - 60_000, storage)).toBe(false);
    expect(claimTrackingNotificationSlot(slot + 60_000, storage)).toBe(true);
  });

  it("ignores a malformed timestamp", () => {
    const storage = fakeStorage();
    storage.values.set(TRACKING_NOTIFICATION_TIMESTAMP_KEY, "not-a-date");
    expect(readLastTrackingNotificationMs(storage)).toBeNull();
    expect(
      claimTrackingNotificationSlot(Date.parse("2026-12-22T10:45:00.000Z"), storage),
    ).toBe(true);
  });
});
