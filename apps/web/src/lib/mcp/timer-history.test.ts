import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMcpAuthInfo } from "./auth-info";
import type { McpDatabase } from "./mcp-database.types";
import {
  findUntrackedTime,
  listTimerHistory,
  UNTRACKED_TIME_SESSION_LIMIT,
} from "./timer-history";

const mocks = vi.hoisted(() => ({
  listSessions: vi.fn(),
  listOpenSessions: vi.fn(),
  getTimezone: vi.fn(),
}));
vi.mock("@ega/data-access", () => ({
  SupabaseTimerSessionRepository: class {
    listSessions = mocks.listSessions;
    listOpenSessions = mocks.listOpenSessions;
  },
  SupabaseTimeContextRepository: class { getTimezone = mocks.getTimezone; },
}));
const auth = createMcpAuthInfo("token", {
  ownerUserId: "00000000-0000-0000-0000-000000000001", oauthClientId: "client",
  grantId: "10000000-0000-0000-0000-000000000001", permissionProfile: "read_only",
  permissionsVersion: 1, permissions: ["timer.read"],
});
const client = () => ({} as SupabaseClient<McpDatabase>);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.listSessions.mockResolvedValue({ ok: true, value: [] });
  mocks.listOpenSessions.mockResolvedValue({ ok: true, value: [] });
  mocks.getTimezone.mockResolvedValue({ ok: true, value: "America/New_York" });
});

it("resolves owner-local inclusive dates across DST with combined task/project filters", async () => {
  await listTimerHistory(client, auth, { from: "2026-03-08", to: "2026-03-08", taskId: "task", projectId: "project" });
  expect(mocks.getTimezone).toHaveBeenCalledWith({ userId: "00000000-0000-0000-0000-000000000001" });
  expect(mocks.listSessions).toHaveBeenCalledWith(expect.anything(), {
    limit: 25, includeClosed: true, startUtcIso: "2026-03-08T05:00:00.000Z", endUtcIso: "2026-03-09T04:00:00.000Z", taskId: "task", projectId: "project",
  });
});
it("honors timezone override, one-sided dates, and explicit open-only history", async () => {
  await listTimerHistory(client, auth, { to: "2026-03-08", timezone: "Asia/Tokyo", includeClosed: false });
  expect(mocks.getTimezone).not.toHaveBeenCalled();
  expect(mocks.listSessions).toHaveBeenCalledWith(expect.anything(), { limit: 25, includeClosed: false, endUtcIso: "2026-03-08T15:00:00.000Z" });
});
it.each([{ from: "2026-02-30" }, { from: "2026-03-09", to: "2026-03-08" }, { timezone: "Invalid/Zone" }])("rejects invalid arguments %j", async (input) => {
  const result = await listTimerHistory(client, auth, input);
  expect(result.structuredContent).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
  expect(mocks.listSessions).not.toHaveBeenCalled();
});
it("fails closed for repository and timezone errors", async () => {
  mocks.listSessions.mockResolvedValue({ ok: false, error: { code: "unknown" } });
  expect((await listTimerHistory(client, auth)).structuredContent).toMatchObject({ ok: false, error: { code: "DEPENDENCY_UNAVAILABLE" } });
  mocks.getTimezone.mockResolvedValue({ ok: false, error: { code: "unknown" } });
  expect((await listTimerHistory(client, auth, { from: "2026-03-08" })).structuredContent).toMatchObject({ ok: false, error: { code: "DEPENDENCY_UNAVAILABLE" } });
});
it("deduplicates sessions and defaults to open-only without dates", async () => {
  const session = { id: "s", taskId: "t", startedAt: "2026-03-08T00:00:00Z", endedAt: null, durationSeconds: null, taskTitle: null };
  mocks.listSessions.mockResolvedValue({ ok: true, value: [session, session] });
  expect((await listTimerHistory(client, auth)).structuredContent).toMatchObject({ ok: true, sessions: [session], count: 1 });
  expect(mocks.listSessions).toHaveBeenCalledWith(expect.anything(), { limit: 25, includeClosed: false });
});

it.each([{ taskId: "task" }, { projectId: "project" }])("forwards independent identity filter %j", async (input) => {
  await listTimerHistory(client, auth, input);
  expect(mocks.listSessions).toHaveBeenCalledWith(expect.anything(), { limit: 25, includeClosed: false, ...input });
});
it("converts a from-only date to an inclusive start with no upper bound", async () => {
  await listTimerHistory(client, auth, { from: "2026-03-08" });
  expect(mocks.listSessions).toHaveBeenCalledWith(expect.anything(), { limit: 25, includeClosed: true, startUtcIso: "2026-03-08T05:00:00.000Z" });
});
it("accepts the restored 200-session maximum and rejects 201", async () => {
  const accepted = await listTimerHistory(client, auth, { limit: 200 });
  expect(accepted.structuredContent).toMatchObject({ ok: true, limit: 200 });
  const rejected = await listTimerHistory(client, auth, { limit: 201 });
  expect(rejected.structuredContent).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
});

describe("findUntrackedTime", () => {
  const MONDAY = "2026-03-09";
  const TUESDAY = "2026-03-10";
  const session = (id: string, startedAt: string, endedAt: string | null) => ({
    id,
    taskId: "bbbbbbbb-0000-4000-8000-000000000001",
    startedAt,
    endedAt,
    durationSeconds: null,
    taskTitle: "Focus",
  });

  it("reports default work hours and one day of gaps, and says the schedule is default", async () => {
    mocks.listSessions.mockResolvedValue({
      ok: true,
      value: [session("session-1", "2026-03-09T09:00:00.000Z", "2026-03-09T10:30:00.000Z")],
    });
    const result = await findUntrackedTime(
      client,
      auth,
      { from: MONDAY, to: MONDAY, timezone: "UTC" },
      { now: new Date("2026-03-10T00:00:00.000Z") },
    );

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      ok: true,
      timezone: "UTC",
      from: MONDAY,
      to: MONDAY,
      schedule: {
        start: "09:00",
        end: "18:00",
        weekdays: [1, 2, 3, 4, 5],
        workHoursAreDefault: true,
        weekdaysAreDefault: true,
      },
      minGapMinutes: 15,
      days: [{
        date: MONDAY,
        isWorkDay: true,
        trackedMinutes: 90,
        gaps: [{
          startedAt: "2026-03-09T10:30:00.000Z",
          endedAt: "2026-03-09T18:00:00.000Z",
          minutes: 450,
        }],
      }],
      totalUntrackedMinutes: 450,
      timerRunning: false,
      activeTimer: null,
    });
    expect((result.structuredContent as { scheduleNote: string }).scheduleNote).toMatch(/default/i);
    expect(mocks.listSessions).toHaveBeenCalledWith(
      { userId: "00000000-0000-0000-0000-000000000001" },
      {
        limit: UNTRACKED_TIME_SESSION_LIMIT,
        includeClosed: true,
        startUtcIso: "2026-03-09T00:00:00.000Z",
        endUtcIso: "2026-03-10T00:00:00.000Z",
      },
    );
    expect(mocks.listOpenSessions).toHaveBeenCalledWith({
      userId: "00000000-0000-0000-0000-000000000001",
    });
    expect(mocks.getTimezone).not.toHaveBeenCalled();
  });

  it("reports several days, skips the weekend, and honors custom work hours and weekdays", async () => {
    const defaultResult = await findUntrackedTime(
      client,
      auth,
      { from: "2026-03-06", to: "2026-03-08", timezone: "UTC" },
      { now: new Date("2026-03-09T12:00:00.000Z") },
    );
    expect(defaultResult.structuredContent).toMatchObject({
      ok: true,
      schedule: { workHoursAreDefault: true, weekdaysAreDefault: true },
      days: [
        {
          date: "2026-03-06",
          isWorkDay: true,
          trackedMinutes: 0,
          gaps: [{ startedAt: "2026-03-06T09:00:00.000Z", endedAt: "2026-03-06T18:00:00.000Z", minutes: 540 }],
        },
        { date: "2026-03-07", isWorkDay: false, trackedMinutes: 0, gaps: [] },
        { date: "2026-03-08", isWorkDay: false, trackedMinutes: 0, gaps: [] },
      ],
      totalUntrackedMinutes: 540,
    });

    const customResult = await findUntrackedTime(
      client,
      auth,
      {
        from: MONDAY,
        to: TUESDAY,
        timezone: "UTC",
        workStart: "10:00",
        workEnd: "12:00",
        weekdays: [1],
        minGapMinutes: 60,
      },
      { now: new Date("2026-03-11T00:00:00.000Z") },
    );
    expect(customResult.structuredContent).toMatchObject({
      ok: true,
      schedule: {
        start: "10:00",
        end: "12:00",
        weekdays: [1],
        workHoursAreDefault: false,
        weekdaysAreDefault: false,
      },
      minGapMinutes: 60,
      days: [
        { date: MONDAY, isWorkDay: true, gaps: [{ minutes: 120 }] },
        { date: TUESDAY, isWorkDay: false, gaps: [] },
      ],
      totalUntrackedMinutes: 120,
    });
  });

  it("counts a running session up to now and reports its state", async () => {
    const running = session("session-running", "2026-03-09T09:30:00.000Z", null);
    mocks.listSessions.mockResolvedValue({ ok: true, value: [running] });
    mocks.listOpenSessions.mockResolvedValue({ ok: true, value: [running] });

    const result = await findUntrackedTime(
      client,
      auth,
      { from: MONDAY, to: MONDAY, timezone: "UTC" },
      { now: new Date("2026-03-09T11:00:00.000Z") },
    );

    expect(result.structuredContent).toMatchObject({
      ok: true,
      days: [{
        date: MONDAY,
        isWorkDay: true,
        trackedMinutes: 90,
        gaps: [{
          startedAt: "2026-03-09T09:00:00.000Z",
          endedAt: "2026-03-09T09:30:00.000Z",
          minutes: 30,
        }],
      }],
      totalUntrackedMinutes: 30,
      timerRunning: true,
      activeTimer: {
        sessionId: "session-running",
        taskId: running.taskId,
        startedAt: running.startedAt,
      },
    });
  });

  it("derives running state from open sessions even when the range is in the past", async () => {
    const running = session("session-outside", "2026-03-09T09:00:00.000Z", null);
    mocks.listOpenSessions.mockResolvedValue({ ok: true, value: [running] });

    const result = await findUntrackedTime(
      client,
      auth,
      { from: "2026-03-06", to: "2026-03-06", timezone: "UTC" },
      { now: new Date("2026-03-09T11:00:00.000Z") },
    );

    expect(result.structuredContent).toMatchObject({
      ok: true,
      timerRunning: true,
      activeTimer: { sessionId: "session-outside", startedAt: running.startedAt },
    });
  });

  it("does not double-count overlapping sessions in trackedMinutes", async () => {
    mocks.listSessions.mockResolvedValue({
      ok: true,
      value: [
        session("session-a", "2026-03-09T09:00:00.000Z", "2026-03-09T10:30:00.000Z"),
        session("session-b", "2026-03-09T10:00:00.000Z", "2026-03-09T11:00:00.000Z"),
      ],
    });

    const result = await findUntrackedTime(
      client,
      auth,
      { from: MONDAY, to: MONDAY, timezone: "UTC" },
      { now: new Date("2026-03-10T00:00:00.000Z") },
    );

    expect(result.structuredContent).toMatchObject({
      ok: true,
      days: [{
        date: MONDAY,
        trackedMinutes: 120,
        gaps: [{
          startedAt: "2026-03-09T11:00:00.000Z",
          endedAt: "2026-03-09T18:00:00.000Z",
          minutes: 420,
        }],
      }],
      totalUntrackedMinutes: 420,
    });
  });

  it("defaults from/to to owner-local today using the stored timezone", async () => {
    mocks.getTimezone.mockResolvedValue({ ok: true, value: "America/New_York" });

    const result = await findUntrackedTime(
      client,
      auth,
      {},
      { now: new Date("2026-03-09T02:00:00.000Z") },
    );

    expect(mocks.getTimezone).toHaveBeenCalledWith({
      userId: "00000000-0000-0000-0000-000000000001",
    });
    expect(result.structuredContent).toMatchObject({
      ok: true,
      timezone: "America/New_York",
      from: "2026-03-08",
      to: "2026-03-08",
      days: [{ date: "2026-03-08", isWorkDay: false, trackedMinutes: 0, gaps: [] }],
      totalUntrackedMinutes: 0,
    });
    expect(mocks.listSessions).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      startUtcIso: "2026-03-08T05:00:00.000Z",
      endUtcIso: "2026-03-09T04:00:00.000Z",
    }));
  });

  it.each([
    [{ from: "2026-03-10", to: "2026-03-09" }],
    [{ from: "2026-02-30" }],
    [{ to: "2026-13-01" }],
    [{ from: "2026-03-01", to: "2026-04-01" }],
    [{ timezone: "Invalid/Zone" }],
    [{ workStart: "09:00" }],
    [{ workEnd: "18:00" }],
    [{ workStart: "18:00", workEnd: "09:00" }],
    [{ workStart: "9:00", workEnd: "18:00" }],
    [{ weekdays: [] }],
    [{ weekdays: [0] }],
    [{ weekdays: [8] }],
    [{ minGapMinutes: 4 }],
    [{ minGapMinutes: 481 }],
    [{ minGapMinutes: 15.5 }],
  ])("rejects invalid arguments %j", async (input) => {
    const createClient = vi.fn(client);
    const result = await findUntrackedTime(createClient, auth, input, {
      now: new Date("2026-03-10T00:00:00.000Z"),
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "INVALID_ARGUMENT" },
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(mocks.listSessions).not.toHaveBeenCalled();
    expect(mocks.getTimezone).not.toHaveBeenCalled();
  });

  it("accepts an inclusive 31-day range and rejects 32 days", async () => {
    const accepted = await findUntrackedTime(
      client,
      auth,
      { from: "2026-03-01", to: "2026-03-31", timezone: "UTC" },
      { now: new Date("2026-04-01T00:00:00.000Z") },
    );
    expect(accepted.structuredContent).toMatchObject({ ok: true });
    expect((accepted.structuredContent as { days: unknown[] }).days).toHaveLength(31);

    const rejected = await findUntrackedTime(
      client,
      auth,
      { from: "2026-03-01", to: "2026-04-01", timezone: "UTC" },
      { now: new Date("2026-04-02T00:00:00.000Z") },
    );
    expect(rejected.structuredContent).toMatchObject({
      ok: false,
      error: { code: "INVALID_ARGUMENT" },
    });
  });

  it("denies callers without timer.read before creating a client", async () => {
    const createClient = vi.fn(client);
    const noTimerAuth = createMcpAuthInfo("token", {
      ownerUserId: "00000000-0000-0000-0000-000000000001",
      oauthClientId: "client",
      grantId: "10000000-0000-0000-0000-000000000001",
      permissionProfile: "read_only",
      permissionsVersion: 1,
      permissions: ["projects.read"],
    });

    const result = await findUntrackedTime(createClient, noTimerAuth, {
      from: MONDAY,
      to: MONDAY,
      timezone: "UTC",
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "PERMISSION_DENIED" },
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(mocks.listSessions).not.toHaveBeenCalled();
  });

  it("fails closed instead of silently truncating session history", async () => {
    const rows = Array.from({ length: UNTRACKED_TIME_SESSION_LIMIT }, (_, index) =>
      session(
        `session-${index}`,
        "2026-03-09T09:00:00.000Z",
        "2026-03-09T10:00:00.000Z",
      ));
    mocks.listSessions.mockResolvedValue({ ok: true, value: rows });

    const result = await findUntrackedTime(
      client,
      auth,
      { from: MONDAY, to: MONDAY, timezone: "UTC" },
      { now: new Date("2026-03-10T00:00:00.000Z") },
    );

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "INVALID_ARGUMENT", message: expect.stringMatching(/too many timer sessions/i) },
    });
  });

  it("fails closed for repository and time context errors", async () => {
    mocks.listSessions.mockResolvedValue({ ok: false, error: { code: "unknown" } });
    expect((await findUntrackedTime(
      client,
      auth,
      { from: MONDAY, to: MONDAY, timezone: "UTC" },
      { now: new Date("2026-03-10T00:00:00.000Z") },
    )).structuredContent).toMatchObject({
      ok: false,
      error: { code: "DEPENDENCY_UNAVAILABLE" },
    });

    mocks.listSessions.mockResolvedValue({ ok: true, value: [] });
    mocks.listOpenSessions.mockResolvedValue({ ok: false, error: { code: "unknown" } });
    expect((await findUntrackedTime(
      client,
      auth,
      { from: MONDAY, to: MONDAY, timezone: "UTC" },
      { now: new Date("2026-03-10T00:00:00.000Z") },
    )).structuredContent).toMatchObject({
      ok: false,
      error: { code: "DEPENDENCY_UNAVAILABLE" },
    });

    mocks.listOpenSessions.mockResolvedValue({ ok: true, value: [] });
    mocks.getTimezone.mockResolvedValue({ ok: false, error: { code: "unknown" } });
    expect((await findUntrackedTime(
      client,
      auth,
      {},
      { now: new Date("2026-03-10T00:00:00.000Z") },
    )).structuredContent).toMatchObject({
      ok: false,
      error: { code: "DEPENDENCY_UNAVAILABLE" },
    });
  });
});
