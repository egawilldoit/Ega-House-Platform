import { describe, expect, it, vi } from "vitest";

import { createMcpAuthInfo } from "./auth-info";
import { createFakeSupabaseClient, createMcpE2eStore } from "./mcp-e2e-mocks";
import { getPermissionsForProfile, type McpPermissionProfile } from "./permissions";
import { createMcpReadToolHandlers } from "./read-tool-handlers";
import { filterToolsByPermissions } from "./tool-discovery";

const NOW = () => new Date("2026-06-15T12:00:00.000Z");

function auth(profile: McpPermissionProfile) {
  return createMcpAuthInfo("token", {
    ownerUserId: "owner",
    oauthClientId: "client",
    grantId: "grant",
    permissionProfile: profile,
    permissionsVersion: 1,
    permissions: getPermissionsForProfile(profile),
  });
}

function setup() {
  const store = createMcpE2eStore();
  const client = createFakeSupabaseClient(store, "token");
  const createUserClient = vi.fn(() => client);
  const read = createMcpReadToolHandlers({
    createUserClient,
    listProjects: vi.fn(),
    listGoals: vi.fn(),
    listTasks: vi.fn(),
    now: NOW,
  });
  return { store, read, createUserClient };
}

function seedWork(store: ReturnType<typeof createMcpE2eStore>) {
  store.seed("projects", { id: "project-1", owner_user_id: "owner", name: "Project", slug: "project", area_id: "area-1" });
  store.seed("areas", { id: "area-1", owner_user_id: "owner", name: "Work" });
  store.seed("tasks", {
    id: "task-1", owner_user_id: "owner", title: "Delivered", status: "done",
    project_id: "project-1", goal_id: null, estimate_minutes: 60, due_date: "2026-06-10",
    created_at: "2026-05-20T09:00:00.000Z", archived_at: null, blocked_reason: null,
  });
  store.seed("task_sessions", {
    id: "session-1", owner_user_id: "owner", task_id: "task-1", work_block_id: null,
    started_at: "2026-06-10T09:00:00.000Z", ended_at: "2026-06-10T10:00:00.000Z",
    duration_seconds: 3600, actor_kind: "owner",
  });
  store.seed("task_sessions", {
    id: "session-2", owner_user_id: "owner", task_id: "task-1", work_block_id: null,
    started_at: "2026-05-27T09:00:00.000Z", ended_at: "2026-05-27T09:30:00.000Z",
    duration_seconds: 1800, actor_kind: "owner",
  });
  // Must be ignored by MCP Work analytics (includeCheckins=false).
  store.seed("daily_checkins", {
    owner_user_id: "owner", local_date: "2026-06-10",
    overtime_minutes: 999, overtime_reason: "should-not-appear", personal_minutes: 500,
  });
  store.seed("task_status_events", {
    owner_user_id: "owner", task_id: "task-1", to_status: "done", occurred_at: "2026-06-10T10:00:00.000Z",
  });
}

function seedMoney(store: ReturnType<typeof createMcpE2eStore>) {
  store.seed("money_periods", {
    id: "period-1", owner_user_id: "owner", start_date: "2026-06-01", end_date: "2026-06-27",
    active_date: "2026-06-15", timezone: "UTC", lifecycle: "tracking",
    initialization: "initialized", opening_movement_id: null,
  });
  store.seed("personal_expenses", {
    id: "movement-1", owner_user_id: "owner", kind: "expense", direction: "out",
    booking_date: "2026-06-09", amount_minor: 303, currency: "MAD", category: "coffee",
    item_label: null, merchant: "Cafe", need_vs_want: "want", payment_method: "cash",
    purpose: "flexible", counts_in_daily: true, period_id: "period-1", deleted_at: null,
  });
}

describe("ega_analytics_work / ega_analytics_money permission separation", () => {
  it("discovers work for workspace profiles and money only for explicit personal_ops readers", () => {
    expect(filterToolsByPermissions(getPermissionsForProfile("read_only"), true)).toContain("ega_analytics_work");
    expect(filterToolsByPermissions(getPermissionsForProfile("read_only"), true)).not.toContain("ega_analytics_money");
    expect(filterToolsByPermissions(getPermissionsForProfile("workspace_manager"), true)).toContain("ega_analytics_work");
    expect(filterToolsByPermissions(getPermissionsForProfile("workspace_manager"), true)).not.toContain("ega_analytics_money");
    expect(filterToolsByPermissions(getPermissionsForProfile("task_manager"), true)).not.toContain("ega_analytics_money");
    expect(filterToolsByPermissions(getPermissionsForProfile("personal_operations"), true)).toContain("ega_analytics_money");
    expect(filterToolsByPermissions(getPermissionsForProfile("personal_operations"), true)).not.toContain("ega_analytics_work");
    for (const profile of ["workspace_money_reader", "workspace_money_writer"] as const) {
      const tools = filterToolsByPermissions(getPermissionsForProfile(profile), true);
      expect(tools).toContain("ega_analytics_work");
      expect(tools).toContain("ega_analytics_money");
    }
  });

  it("read_only and workspace_manager can call work but money is denied before any client use", async () => {
    for (const profile of ["read_only", "workspace_manager"] as const) {
      const { store, read, createUserClient } = setup();
      seedWork(store);
      const work = await read.analyticsWork(auth(profile), { from: "2026-06-01", to: "2026-06-14", timezone: "UTC" });
      expect(work.structuredContent).toMatchObject({ ok: true, range: "custom" });
      const callsAfterWork = createUserClient.mock.calls.length;
      expect(callsAfterWork).toBeGreaterThan(0);
      const money = await read.analyticsMoney(auth(profile), {});
      expect(money.structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
      expect(createUserClient.mock.calls.length).toBe(callsAfterWork);
    }
  });

  it("personal_operations can call money but not work (no tasks.read), with zero client use on denial", async () => {
    const { store, read, createUserClient } = setup();
    seedMoney(store);
    const money = await read.analyticsMoney(auth("personal_operations"), { mode: "periods", timezone: "UTC" });
    expect(money.structuredContent).toMatchObject({ ok: true, available: true, currency: "MAD" });
    const callsAfterMoney = createUserClient.mock.calls.length;
    const work = await read.analyticsWork(auth("personal_operations"), {});
    expect(work.structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
    expect(createUserClient.mock.calls.length).toBe(callsAfterMoney);
  });

  it("workspace_money_reader and workspace_money_writer can call both", async () => {
    for (const profile of ["workspace_money_reader", "workspace_money_writer"] as const) {
      const { store, read } = setup();
      seedWork(store);
      seedMoney(store);
      expect((await read.analyticsWork(auth(profile), { timezone: "UTC" })).structuredContent).toMatchObject({ ok: true });
      expect((await read.analyticsMoney(auth(profile), { timezone: "UTC" })).structuredContent).toMatchObject({ ok: true, available: true, currency: "MAD" });
    }
  });
});

describe("ega_analytics_work behavior", () => {
  it("returns compact summary by default and full series with includeDetails, never touching checkins", async () => {
    const { store, read } = setup();
    seedWork(store);
    const summary = await read.analyticsWork(auth("read_only"), { from: "2026-06-01", to: "2026-06-14", timezone: "UTC" });
    const content = summary.structuredContent as Record<string, unknown>;
    expect(content).toMatchObject({
      ok: true,
      range: "custom",
      window: { startDate: "2026-06-01", endDateExclusive: "2026-06-15", dayCount: 14 },
      previousWindow: { startDate: "2026-05-18", endDateExclusive: "2026-06-01" },
      focus: { totalTrackedSeconds: 3600, previousTotalTrackedSeconds: 1800 },
      throughput: { tasksCompleted: 1, checkins: { count: 0, totalOvertimeMinutes: 0 } },
    });
    expect(content).not.toHaveProperty("dailySeries");
    expect(content).not.toHaveProperty("weeklySeries");
    expect(content).not.toHaveProperty("timingMatrixMinutes");

    const detailed = await read.analyticsWork(auth("read_only"), { from: "2026-06-01", to: "2026-06-14", timezone: "UTC", includeDetails: true });
    const detailedContent = detailed.structuredContent as Record<string, unknown>;
    expect(detailedContent.dailySeries).toHaveLength(14);
    expect(detailedContent).toHaveProperty("timingMatrixMinutes");
    expect(JSON.stringify(detailedContent)).not.toContain("should-not-appear");
  });

  it("counts MCP-retro-logged agent sessions by default and honors explicit owner filtering", async () => {
    const { store, read } = setup();
    seedWork(store);
    // ega_log_timer_session runs under the MCP JWT and is stamped actor_kind
    // 'agent'; it is still owner work and Weekly Review counts it.
    store.seed("task_sessions", {
      id: "session-agent", owner_user_id: "owner", task_id: "task-1", work_block_id: null,
      started_at: "2026-06-11T09:00:00.000Z", ended_at: "2026-06-11T09:30:00.000Z",
      duration_seconds: 1800, actor_kind: "agent",
    });
    const defaultSummary = await read.analyticsWork(auth("read_only"), { from: "2026-06-01", to: "2026-06-14", timezone: "UTC" });
    expect(defaultSummary.structuredContent).toMatchObject({ ok: true, actor: "all", focus: { totalTrackedSeconds: 5400 } });
    const ownerOnly = await read.analyticsWork(auth("read_only"), { from: "2026-06-01", to: "2026-06-14", timezone: "UTC", actor: "owner" });
    expect(ownerOnly.structuredContent).toMatchObject({ ok: true, actor: "owner", focus: { totalTrackedSeconds: 3600 } });
  });

  it("serves bounded drilldown slices on request", async () => {
    const { store, read } = setup();
    seedWork(store);
    const result = await read.analyticsWork(auth("workspace_manager"), {
      from: "2026-06-01", to: "2026-06-14", timezone: "UTC",
      drilldown: { kind: "day", localDate: "2026-06-10" }, detailLimit: 1,
    });
    expect(result.structuredContent).toMatchObject({
      ok: true,
      drilldown: { hasMore: false, rows: [expect.objectContaining({ id: "session-1", durationSeconds: 3600 })] },
    });
  });

  it("rejects invalid custom ranges, timezones, drilldowns and detail limits before client use", async () => {
    const { read, createUserClient } = setup();
    const invalid = [
      { from: "2026-06-10" },
      { to: "2026-06-10" },
      { from: "2026-06-10", to: "2026-06-01" },
      { from: "2026-02-30", to: "2026-03-01" },
      { from: "2025-01-01", to: "2026-02-04" },
      { timezone: "Mars/Olympus" },
      { drilldown: { kind: "day", localDate: "2026-02-30" } as never },
      { drilldown: { kind: "heatmapCell", dayOfWeek: 7, hour: 9 } as never },
      { detailLimit: 0 },
      { detailLimit: 101 },
    ] as const;
    for (const input of invalid) {
      const result = await read.analyticsWork(auth("read_only"), input as never);
      expect(result.structuredContent).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    }
    expect(createUserClient).not.toHaveBeenCalled();
  });
});

describe("ega_analytics_money behavior", () => {
  it("returns compact MAD summary by default and full series with includeDetails", async () => {
    const { store, read } = setup();
    seedMoney(store);
    const summary = await read.analyticsMoney(auth("personal_operations"), { from: "2026-06-01", to: "2026-06-14", timezone: "UTC" });
    const content = summary.structuredContent as Record<string, unknown>;
    expect(content).toMatchObject({
      ok: true,
      available: true,
      currency: "MAD",
      window: { mode: "calendar", range: "custom", startDate: "2026-06-01", previousStartDate: "2026-05-18", endDateExclusive: "2026-06-15" },
      cashflow: { expenseMinor: 303 },
    });
    expect(content).not.toHaveProperty("dailySeries");
    expect(content).not.toHaveProperty("weeklySeries");
    expect(JSON.stringify(content)).toContain("coffee");

    const detailed = await read.analyticsMoney(auth("personal_operations"), { from: "2026-06-01", to: "2026-06-14", timezone: "UTC", includeDetails: true });
    const detailedContent = detailed.structuredContent as Record<string, unknown>;
    expect(detailedContent.dailySeries).toHaveLength(14);
  });

  it("serves bounded movement drilldown slices on request", async () => {
    const { store, read } = setup();
    seedMoney(store);
    const result = await read.analyticsMoney(auth("personal_operations"), {
      mode: "calendar", range: "30d", timezone: "UTC",
      drilldown: { kind: "category", category: "coffee" }, detailLimit: 1,
    });
    expect(result.structuredContent).toMatchObject({
      ok: true,
      drilldown: { hasMore: false, rows: [expect.objectContaining({ id: "movement-1", amountMinor: 303 })] },
    });
  });

  it("reports unavailable explicitly instead of fabricating zero when Money is uninitialized", async () => {
    const { read } = setup();
    const result = await read.analyticsMoney(auth("personal_operations"), { mode: "periods", timezone: "UTC" });
    expect(result.structuredContent).toMatchObject({ ok: true, available: false, reason: "uninitialized", currency: "MAD" });
    expect(result.structuredContent).not.toHaveProperty("cashflow");
  });

  it("rejects invalid custom ranges and drilldowns before client use", async () => {
    const { read, createUserClient } = setup();
    for (const input of [
      { from: "2026-06-01" },
      { from: "2026-06-10", to: "2026-06-01" },
      { from: "2026-02-30", to: "2026-03-01" },
      { from: "2025-01-01", to: "2026-02-04" },
      { timezone: "Nowhere/Special" },
      { drilldown: { kind: "week", weekStart: "2026-13-01" } as never },
      { detailLimit: 200 },
    ] as const) {
      const result = await read.analyticsMoney(auth("personal_operations"), input as never);
      expect(result.structuredContent).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    }
    expect(createUserClient).not.toHaveBeenCalled();
  });
});
