import { describe, expect, it, vi } from "vitest";
import { createMcpAuthInfo } from "./auth-info";
import { createMcpReadToolHandlers } from "./read-tool-handlers";
import { createMcpWriteToolHandlers } from "./write-tool-handlers";
import { createFakeSupabaseClient, createMcpE2eStore } from "./mcp-e2e-mocks";
import { filterToolsByPermissions } from "./tool-discovery";

const auth = (permissions: Parameters<typeof filterToolsByPermissions>[0]) => createMcpAuthInfo("token", {
  ownerUserId: "owner", oauthClientId: "client", grantId: "grant",
  permissionProfile: "workspace_manager", permissionsVersion: 1,
  permissions: [...permissions],
});
function setup() {
  const store = createMcpE2eStore();
  const client = createFakeSupabaseClient(store, "token");
  const read = createMcpReadToolHandlers({ createUserClient: () => client, listProjects: vi.fn(), listGoals: vi.fn(), listTasks: vi.fn() });
  const write = createMcpWriteToolHandlers({ createUserClient: () => client }, true);
  return { store, read, write };
}
const operationId = "11111111-1111-4111-8111-111111111111";
describe("Weekly Review MCP", () => {
  it("requires both workspace task and timer access before accessing data", async () => {
    const read = createMcpReadToolHandlers({ createUserClient: () => { throw new Error("must not access data"); }, listProjects: vi.fn(), listGoals: vi.fn(), listTasks: vi.fn() });
    for (const permissions of [["tasks.read"], ["timer.read"], []] as const) {
      expect((await read.getWeeklyReview(auth(permissions), {})).structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
    }
    expect(filterToolsByPermissions(["timer.read"], true)).not.toContain("ega_get_weekly_review");
    expect(filterToolsByPermissions(["tasks.update"], false)).not.toContain("ega_save_weekly_review");
  });
  it("rejects invalid dates and timezones", async () => {
    const { read } = setup();
    for (const input of [{ weekOf: "2026-02-30" }, { timezone: "Mars/Olympus" }]) {
      expect((await read.getWeeklyReview(auth(["tasks.read", "timer.read"]), input)).structuredContent).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    }
  });
  it("reads linked completed and blocked work, time, estimates, routine budgets and comparison", async () => {
    const { store, read } = setup();
    store.seed("projects", { id: "project", owner_user_id: "owner", name: "Project", slug: "project" });
    store.seed("goals", { id: "goal", owner_user_id: "owner", title: "Goal" });
    store.seed("tasks", { id: "done", owner_user_id: "owner", title: "Delivered", status: "done", project_id: "project", goal_id: "goal", estimate_minutes: 60, updated_at: "2026-09-01T10:00:00Z", completed_at: "2026-08-27T10:00:00Z" });
    store.seed("tasks", { id: "blocked", owner_user_id: "owner", title: "Waiting", status: "blocked", project_id: "project", blocked_reason: "Approval" });
    store.seed("areas", { id: "area", owner_user_id: "owner", name: "Work" });
    store.seed("daily_work_blocks", { id: "block", owner_user_id: "owner", local_date: "2026-08-27", title: "Core", kind: "core", status: "completed", budget_minutes: 60, starts_at: "2026-08-27T09:00:00Z", ends_at: "2026-08-27T10:00:00Z", updated_at: "2026-08-27T09:30:00Z", area_id: "area" });
    store.seed("task_sessions", { owner_user_id: "owner", task_id: "done", started_at: "2026-08-27T09:00:00Z", ended_at: "2026-08-27T09:30:00Z", duration_seconds: 1800, work_block_id: "block" });
    const result = await read.getWeeklyReview(auth(["tasks.read", "timer.read"]), { weekOf: "2026-08-27", timezone: "UTC" });
    expect(result.structuredContent).toMatchObject({ ok: true,
      window: { weekStart: "2026-08-24", weekEnd: "2026-08-30", timezone: "UTC" },
      completedTasks: [expect.objectContaining({ id: "done", trackedSeconds: 1800, href: "/tasks/projects/project#task-done" })],
      stats: { blockedTasks: [expect.objectContaining({ id: "blocked", blockedReason: "Approval", href: "/tasks/projects/project#task-blocked" })] },
      routine: { status: "available", evidence: { plannedVsActual: { plannedCoreMinutes: 60, trackedSeconds: 1800, byBlock: [expect.objectContaining({ plannedMinutes: 60, trackedSeconds: 1800 })], byArea: [expect.objectContaining({ name: "Work", plannedMinutes: 60, trackedSeconds: 1800 })] } } },
      estimateAccuracy: { tasks: [expect.objectContaining({ taskId: "done", estimateMinutes: 60, trackedSeconds: 1800, href: "/tasks/projects/project#task-done" })] },
      pastReviews: [],
    });
    expect(result.structuredContent).toHaveProperty("comparison");
    expect(result.structuredContent).toHaveProperty("trackedLabel");
    expect(JSON.stringify(result)).not.toMatch(/money|reserve|balance/i);
  });
  it("saves, replays, then updates one owner-scoped review", async () => {
    const { store, write } = setup();
    const input = { operationId, weekOf: "2026-08-27", timezone: "UTC", summary: "Shipped", wins: "Delivery" };
    const first = await write.saveWeeklyReview(auth(["tasks.update"]), input);
    expect(first.isError).toBeUndefined();
    const replay = await write.saveWeeklyReview(auth(["tasks.update"]), input);
    expect(replay.structuredContent).toEqual(first.structuredContent);
    expect(store.tables.get("week_reviews")).toHaveLength(1);
    const updated = await write.saveWeeklyReview(auth(["tasks.update"]), { operationId: "22222222-2222-4222-8222-222222222222", weekOf: "2026-08-27", timezone: "UTC", summary: "Updated" });
    expect(updated.isError).toBeUndefined();
    // Omitted wins must be preserved, not wiped to null.
    expect(store.tables.get("week_reviews")).toEqual([expect.objectContaining({ owner_user_id: "owner", week_start: "2026-08-24", week_end: "2026-08-30", summary: "Updated", wins: "Delivery" })]);
    const cleared = await write.saveWeeklyReview(auth(["tasks.update"]), { operationId: "33333333-3333-4333-8333-333333333333", weekOf: "2026-08-27", timezone: "UTC", summary: "Updated", wins: null });
    expect(cleared.isError).toBeUndefined();
    expect(store.tables.get("week_reviews")).toEqual([expect.objectContaining({ summary: "Updated", wins: null })]);
  });
  it("denies read-only writes and empty summaries", async () => {
    const { store, write } = setup();
    const denied = await write.saveWeeklyReview(auth(["tasks.read", "timer.read"]), { operationId, summary: "Text" });
    expect(denied.structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
    const invalid = await write.saveWeeklyReview(auth(["tasks.update"]), { operationId, summary: " " });
    expect(invalid.structuredContent).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    expect(store.tables.get("week_reviews") ?? []).toHaveLength(0);
  });
});
