import { describe, expect, it } from "vitest";

import { DEFAULT_WORK_SCHEDULE } from "@ega/domain/tracking";

import { getUntrackedTodayState } from "./untracked";

const schedule = DEFAULT_WORK_SCHEDULE;

describe("untracked today state", () => {
  it("lists work-hour gaps up to now with owner-local prefill wall times", () => {
    const state = getUntrackedTodayState({
      now: new Date("2026-12-22T10:30:00.000Z"),
      timezone: "UTC",
      schedule,
      sessions: [],
    });

    expect(state).toEqual({
      visible: true,
      date: "2026-12-22",
      gaps: [
        {
          startIso: "2026-12-22T09:00:00.000Z",
          endIso: "2026-12-22T10:30:00.000Z",
          minutes: 90,
          date: "2026-12-22",
          startTime: "09:00",
          endTime: "10:30",
        },
      ],
    });
  });

  it("includes completed and running sessions from the server model", () => {
    const state = getUntrackedTodayState({
      now: new Date("2026-12-22T11:00:00.000Z"),
      timezone: "UTC",
      schedule,
      sessions: [
        {
          startedAt: "2026-12-22T09:00:00.000Z",
          endedAt: "2026-12-22T09:30:00.000Z",
        },
        {
          startedAt: "2026-12-22T10:00:00.000Z",
          endedAt: null,
        },
      ],
    });

    expect(state.visible).toBe(true);
    if (!state.visible) return;
    expect(state.gaps).toHaveLength(1);
    expect(state.gaps[0]).toMatchObject({
      startIso: "2026-12-22T09:30:00.000Z",
      endIso: "2026-12-22T10:00:00.000Z",
      minutes: 30,
      startTime: "09:30",
      endTime: "10:00",
    });
  });

  it("drops breaks shorter than the default 15 minute minimum", () => {
    const state = getUntrackedTodayState({
      now: new Date("2026-12-22T10:20:00.000Z"),
      timezone: "UTC",
      schedule,
      sessions: [
        {
          startedAt: "2026-12-22T09:00:00.000Z",
          endedAt: "2026-12-22T10:00:00.000Z",
        },
        {
          startedAt: "2026-12-22T10:10:00.000Z",
          endedAt: "2026-12-22T10:20:00.000Z",
        },
      ],
    });

    expect(state).toEqual({ visible: true, date: "2026-12-22", gaps: [] });
  });

  it("uses the owner timezone for the date, work window and wall times", () => {
    const state = getUntrackedTodayState({
      now: new Date("2026-12-22T09:30:00.000Z"),
      timezone: "Europe/Paris",
      schedule,
      sessions: [],
    });

    expect(state.visible).toBe(true);
    if (!state.visible) return;
    expect(state.date).toBe("2026-12-22");
    expect(state.gaps).toEqual([
      {
        startIso: "2026-12-22T08:00:00.000Z",
        endIso: "2026-12-22T09:30:00.000Z",
        minutes: 90,
        date: "2026-12-22",
        startTime: "09:00",
        endTime: "10:30",
      },
    ]);
  });

  it("hides on non-work days and when the timezone is unavailable", () => {
    expect(
      getUntrackedTodayState({
        now: new Date("2026-12-26T10:00:00.000Z"),
        timezone: "UTC",
        schedule,
        sessions: [],
      }),
    ).toEqual({ visible: false, date: "2026-12-26" });
    expect(
      getUntrackedTodayState({
        now: new Date("2026-12-22T10:00:00.000Z"),
        timezone: null,
        schedule,
        sessions: [],
      }),
    ).toEqual({ visible: false, date: null });
    expect(
      getUntrackedTodayState({
        now: new Date("2026-12-22T10:00:00.000Z"),
        timezone: "Invalid/Zone",
        schedule,
        sessions: [],
      }),
    ).toEqual({ visible: false, date: null });
  });
});
