import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMcpAuthInfo } from "./auth-info";
import type { McpDatabase } from "./mcp-database.types";
import { listTimerHistory } from "./timer-history";

const mocks = vi.hoisted(() => ({ listSessions: vi.fn(), getTimezone: vi.fn() }));
vi.mock("@ega/data-access", () => ({
  SupabaseTimerSessionRepository: class { listSessions = mocks.listSessions; },
  SupabaseTimeContextRepository: class { getTimezone = mocks.getTimezone; },
}));
const auth = createMcpAuthInfo("token", {
  ownerUserId: "00000000-0000-0000-0000-000000000001", oauthClientId: "client",
  grantId: "10000000-0000-0000-0000-000000000001", permissionProfile: "read_only",
  permissionsVersion: 1, permissions: ["timer.read"],
});
const client = () => ({} as SupabaseClient<McpDatabase>);
beforeEach(() => { vi.clearAllMocks(); mocks.listSessions.mockResolvedValue({ ok: true, value: [] }); mocks.getTimezone.mockResolvedValue({ ok: true, value: "America/New_York" }); });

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
