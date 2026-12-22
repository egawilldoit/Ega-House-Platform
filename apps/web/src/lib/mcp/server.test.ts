import { createMcpHandler, McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { describe, expect, it, vi } from "vitest";
import type { z } from "zod-v4";

import {
  registerMcpReadTools,
  registerMcpToolsForPrincipal,
  registerMcpWriteTools,
  type McpWriteToolHandlers,
} from "@/lib/mcp/server";
import { filterToolsByPermissions, getAllToolNames } from "@/lib/mcp/tool-discovery";

type Registration = {
  name: string;
  config: Record<string, unknown>;
  handler: (...args: unknown[]) => unknown;
};

function createFakeServer() {
  const registrations: Registration[] = [];
  return {
    registrations,
    server: {
      registerTool: vi.fn(
        (
          name: string,
          config: Record<string, unknown>,
          handler: (...args: unknown[]) => unknown,
        ) => {
          registrations.push({ name, config, handler });
        },
      ),
    } as unknown as McpServer,
  };
}

function createHandlers() {
  return {
    getWeeklyReview: vi.fn().mockResolvedValue({ content: [] }),
    analyticsWork: vi.fn().mockResolvedValue({ content: [] }),
    analyticsMoney: vi.fn().mockResolvedValue({ content: [] }),
    getCalendarSyncStatus: vi.fn().mockResolvedValue({ content: [] }),
    previewTaskReschedule: vi.fn().mockResolvedValue({ content: [] }),
    getCapabilities: vi.fn().mockResolvedValue({ content: [] }),
    listProjects: vi.fn().mockResolvedValue({ content: [] }),
    listGoals: vi.fn().mockResolvedValue({ content: [] }),
    listTasks: vi.fn().mockResolvedValue({ content: [] }),
    search: vi.fn().mockResolvedValue({ content: [] }),
    listQuickNotes: vi.fn().mockResolvedValue({ content: [] }),
    getWorkspaceHealth: vi.fn().mockResolvedValue({ content: [] }),
    getTask: vi.fn().mockResolvedValue({ content: [] }),
    getTodayPlan: vi.fn().mockResolvedValue({ content: [] }),
    previewTodayPlan: vi.fn().mockResolvedValue({ content: [] }),
    listTimerSessions: vi.fn().mockResolvedValue({ content: [] } as CallToolResult),
    findUntrackedTime: vi.fn().mockResolvedValue({ content: [] } as CallToolResult),
    personalOpsSummary: vi.fn().mockResolvedValue({ content: [] }),
    personalOpsExpensesList: vi.fn().mockResolvedValue({ content: [] }),
    personalOpsCheckinGet: vi.fn().mockResolvedValue({ content: [] }),
    getMoneyExpense: vi.fn().mockResolvedValue({ content: [] }),
    listMoneyLedger: vi.fn().mockResolvedValue({ content: [] }),
    moneyState: vi.fn().mockResolvedValue({ content: [] }),
    moneyPreviewPurchase: vi.fn().mockResolvedValue({ content: [] }),
    moneyMatchCharge: vi.fn().mockResolvedValue({ content: [] }),
    moneyReconcile: vi.fn().mockResolvedValue({ content: [] }),
    moneyOperationStatus: vi.fn().mockResolvedValue({ content: [] }),
    moneyRolloverPreview: vi.fn().mockResolvedValue({ content: [] }),
    moneyRolloverVariances: vi.fn().mockResolvedValue({ content: [] }),
    moneyMovementList: vi.fn().mockResolvedValue({ content: [] }),
    moneyMovementGet: vi.fn().mockResolvedValue({ content: [] }),
    moneyBudgetGet: vi.fn().mockResolvedValue({ content: [] }),
    moneyCoffeeWindow: vi.fn().mockResolvedValue({ content: [] }),
    moneyCoffeeVisitList: vi.fn().mockResolvedValue({ content: [] }),
    moneyObligationsList: vi.fn().mockResolvedValue({ content: [] }),
    moneyObligationGet: vi.fn().mockResolvedValue({ content: [] }),
    moneyObligationTemplatesList: vi.fn().mockResolvedValue({ content: [] }),
    moneyObligationsSummary: vi.fn().mockResolvedValue({ content: [] }),
  };
}

function getInputSchema(registration: Registration): z.ZodTypeAny {
  return registration.config.inputSchema as z.ZodTypeAny;
}

describe("registerMcpReadTools", () => {
  it("registers exactly the read tools including personal operations", () => {
    const fake = createFakeServer();

    registerMcpReadTools(fake.server, createHandlers());

    expect(fake.registrations.map(({ name }) => name)).toEqual([
      "ega_get_weekly_review",
      "ega_analytics_work",
      "ega_analytics_money",
      "ega_get_calendar_sync_status",
      "ega_preview_task_reschedule",
      "ega_get_capabilities",
      "ega_list_projects",
      "ega_list_goals",
      "ega_list_tasks",
      "ega_search",
      "ega_list_quick_notes",
      "ega_get_workspace_health",
      "ega_get_task",
      "ega_get_today_plan",
      "ega_preview_today_plan",
      "ega_personal_ops_summary",
      "ega_personal_ops_expenses_list",
      "ega_personal_ops_checkin_get",
      "ega_money_get",
      "ega_money_ledger_list",
      "ega_money_state",
      "ega_money_preview_purchase",
      "ega_money_match_charge",
      "ega_money_reconcile",
      "ega_money_operation_status",
      "ega_money_rollover_preview",
      "ega_money_rollover_variances",
      "ega_money_movement_list",
      "ega_money_movement_get",
      "ega_money_budget_get",
      "ega_money_coffee_window",
      "ega_money_coffee_visits_list",
      "ega_money_obligations_list",
      "ega_money_obligation_get",
      "ega_money_obligation_templates_list",
      "ega_money_obligation_summary",
      "ega_list_timer_sessions",
      "ega_find_untracked_time",
    ]);
  });

  it("marks every registered tool read-only, idempotent, and closed-world", () => {
    const fake = createFakeServer();
    registerMcpReadTools(fake.server, createHandlers());

    for (const registration of fake.registrations) {
      expect(registration.config.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
    }
  });

  it("uses strict schemas that reject unknown keys", () => {
    const fake = createFakeServer();
    registerMcpReadTools(fake.server, createHandlers());

    for (const registration of fake.registrations) {
      expect(
        getInputSchema(registration).safeParse({ unexpected: true }).success,
      ).toBe(false);
    }
  });

  it("uses a bounded integer limit for list tools", () => {
    const fake = createFakeServer();
    registerMcpReadTools(fake.server, createHandlers());

    for (const name of [
      "ega_list_projects",
      "ega_list_goals",
      "ega_list_tasks",
    ]) {
      const registration = fake.registrations.find((item) => item.name === name)!;
      const schema = getInputSchema(registration);

      expect(schema.safeParse({ limit: 25 }).success).toBe(true);
      expect(schema.safeParse({ limit: 0 }).success).toBe(false);
      expect(schema.safeParse({ limit: 101 }).success).toBe(false);
      expect(schema.safeParse({ limit: 1.5 }).success).toBe(false);
    }
  });

  it("exposes reachable Money ledger continuation and version-pinned edits", () => {
    const fake = createFakeServer();
    registerMcpReadTools(fake.server, createHandlers());
    registerMcpWriteTools(fake.server, {} as McpWriteToolHandlers);

    const ledger = fake.registrations.find(
      (item) => item.name === "ega_money_ledger_list",
    )!;
    const ledgerSchema = getInputSchema(ledger);
    expect(
      ledgerSchema.safeParse({ limit: 25, offset: 50 }).success,
    ).toBe(true);
    expect(ledgerSchema.safeParse({ offset: -1 }).success).toBe(false);
    expect(ledgerSchema.safeParse({ offset: 1_000_001 }).success).toBe(false);

    const update = fake.registrations.find(
      (item) => item.name === "ega_money_update_expense",
    )!;
    const updateSchema = getInputSchema(update);
    const id = "550e8400-e29b-41d4-a716-446655440000";
    const operationId = "650e8400-e29b-41d4-a716-446655440000";
    expect(
      updateSchema.safeParse({
        expenseId: id,
        expectedVersion: 2,
        note: null,
        operationId,
      }).success,
    ).toBe(true);
    expect(
      updateSchema.safeParse({ expenseId: id, note: "x", operationId }).success,
    ).toBe(false);

    const remove = fake.registrations.find(
      (item) => item.name === "ega_money_delete_expense",
    )!;
    expect(
      getInputSchema(remove).safeParse({
        expenseId: id,
        expectedVersion: 2,
        operationId,
      }).success,
    ).toBe(true);
  });

  it("registers a non-colliding, kind-bounded MONEY-04 movement family", () => {
    const fake = createFakeServer();
    registerMcpReadTools(fake.server, createHandlers());
    registerMcpWriteTools(fake.server, {} as McpWriteToolHandlers);

    const names = fake.registrations.map(({ name }) => name);
    expect(names.filter((name) => name === "ega_money_state")).toHaveLength(1);
    expect(names.filter((name) => name === "ega_money_ledger_list")).toHaveLength(1);
    expect(names).toContain("ega_money_movement_list");
    expect(names).toContain("ega_money_movement_get");

    const movementList = fake.registrations.find(
      (item) => item.name === "ega_money_movement_list",
    )!;
    const listSchema = getInputSchema(movementList);
    expect(listSchema.safeParse({ kind: "income", limit: 10 }).success).toBe(true);
    expect(listSchema.safeParse({ kind: "transfer" }).success).toBe(false);

    const movementGet = fake.registrations.find(
      (item) => item.name === "ega_money_movement_get",
    )!;
    const getSchema = getInputSchema(movementGet);
    const movementId = "550e8400-e29b-41d4-a716-446655440001";
    expect(getSchema.safeParse({ movementId }).success).toBe(true);
    expect(getSchema.safeParse({}).success).toBe(false);

    const operationId = "650e8400-e29b-41d4-a716-446655440001";
    const create = fake.registrations.find(
      (item) => item.name === "ega_money_create_movement",
    )!;
    const createSchema = getInputSchema(create);
    expect(
      createSchema.safeParse({
        kind: "income",
        amountMinor: 20000,
        bookingDate: "2026-11-09",
        idempotencyKey: "income-1",
        operationId,
      }).success,
    ).toBe(true);
    // Opening cash stays owned by MONEY-03 period initialization.
    expect(
      createSchema.safeParse({
        kind: "opening",
        amountMinor: 50000,
        bookingDate: "2026-11-01",
        idempotencyKey: "opening-1",
        operationId,
      }).success,
    ).toBe(false);

    const update = fake.registrations.find(
      (item) => item.name === "ega_money_update_movement",
    )!;
    const updateSchema = getInputSchema(update);
    expect(
      updateSchema.safeParse({ movementId, version: 1, countsInDaily: false, operationId })
        .success,
    ).toBe(true);
    expect(updateSchema.safeParse({ movementId, operationId }).success).toBe(false);
  });

  it("registers the MONEY-09 close tool with full final-purchase shape and no owner field", () => {
    const fake = createFakeServer();
    registerMcpReadTools(fake.server, createHandlers());
    registerMcpWriteTools(fake.server, {} as McpWriteToolHandlers);
    const close = fake.registrations.find(
      (item) => item.name === "ega_money_close_day",
    )!;
    expect(close).toBeTruthy();
    const schema = getInputSchema(close);
    const operationId = "750e8400-e29b-41d4-a716-446655440001";
    expect(
      schema.safeParse({
        version: 3,
        operationId,
        note: "Closed with chicken",
        finalPurchases: [
          {
            amountMinor: 1100,
            category: "coffee",
            needVsWant: "want",
            countsInDaily: true,
            idempotencyKey: "close-purchase-1",
          },
        ],
      }).success,
    ).toBe(true);
    expect(schema.safeParse({ operationId }).success).toBe(false);
    expect(
      schema.safeParse({
        version: 3,
        operationId,
        ownerUserId: "attacker",
      }).success,
    ).toBe(false);
  });

  it("exposes the strict untracked-time input schema", () => {
    const fake = createFakeServer();
    registerMcpReadTools(fake.server, createHandlers());
    const registration = fake.registrations.find(
      (item) => item.name === "ega_find_untracked_time",
    )!;
    const schema = getInputSchema(registration);

    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({
      from: "2026-03-01",
      to: "2026-03-31",
      timezone: "UTC",
      workStart: "08:00",
      workEnd: "16:00",
      weekdays: [1, 2, 3, 4, 5],
      minGapMinutes: 30,
    }).success).toBe(true);
    expect(schema.safeParse({ workStart: "08:00" }).success).toBe(false);
    expect(schema.safeParse({ workEnd: "16:00" }).success).toBe(false);
    expect(schema.safeParse({ workStart: "16:00", workEnd: "08:00" }).success).toBe(false);
    expect(schema.safeParse({ from: "2026-03-01", to: "2026-02-28" }).success).toBe(false);
    expect(schema.safeParse({ from: "2026-03-01", to: "2026-04-01" }).success).toBe(false);
    expect(schema.safeParse({ weekdays: [] }).success).toBe(false);
    expect(schema.safeParse({ weekdays: [0] }).success).toBe(false);
    expect(schema.safeParse({ weekdays: [8] }).success).toBe(false);
    expect(schema.safeParse({ minGapMinutes: 4 }).success).toBe(false);
    expect(schema.safeParse({ minGapMinutes: 481 }).success).toBe(false);
    expect(schema.safeParse({ unexpected: true }).success).toBe(false);
  });

  it("validates UUID project and goal filters", () => {
    const fake = createFakeServer();
    registerMcpReadTools(fake.server, createHandlers());

    const goals = fake.registrations.find(
      (item) => item.name === "ega_list_goals",
    )!;
    const tasks = fake.registrations.find(
      (item) => item.name === "ega_list_tasks",
    )!;
    const uuid = "550e8400-e29b-41d4-a716-446655440000";

    expect(getInputSchema(goals).safeParse({ projectId: uuid }).success).toBe(true);
    expect(getInputSchema(goals).safeParse({ projectId: "project-1" }).success).toBe(false);
    expect(getInputSchema(tasks).safeParse({ goalId: uuid }).success).toBe(true);
    expect(getInputSchema(tasks).safeParse({ goalId: "goal-1" }).success).toBe(false);
  });

  it("accepts task relocation fields through the MCP update schema", () => {
    const fake = createFakeServer();
    registerMcpToolsForPrincipal(
      fake.server,
      createHandlers(),
      {} as McpWriteToolHandlers,
      new Set(["ega_update_task"]),
    );
    const updateTask = fake.registrations.find(
      (item) => item.name === "ega_update_task",
    )!;
    const schema = getInputSchema(updateTask);

    expect(schema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      operationId: "650e8400-e29b-41d4-a716-446655440000",
      projectId: "750e8400-e29b-41d4-a716-446655440000",
    }).success).toBe(true);
    expect(schema.safeParse({
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      operationId: "650e8400-e29b-41d4-a716-446655440000",
      goalId: "750e8400-e29b-41d4-a716-446655440000",
    }).success).toBe(true);
  });

  it("registers every advertised read/write tool exactly once", () => {
    const fake = createFakeServer();
    const allowed = new Set(filterToolsByPermissions([
      "projects.read", "projects.create", "projects.update",
      "goals.read", "goals.create", "goals.update",
      "tasks.read", "tasks.create", "tasks.update",
      "today.read", "today.update", "timer.read", "timer.create", "timer.update",
      "personal_ops.read", "personal_ops.write",
    ], true));

    registerMcpToolsForPrincipal(
      fake.server,
      createHandlers(),
      {} as McpWriteToolHandlers,
      allowed,
    );

    expect(fake.registrations.map(({ name }) => name).sort()).toEqual(
      getAllToolNames().sort(),
    );
    expect(new Set(fake.registrations.map(({ name }) => name)).size).toBe(
      fake.registrations.length,
    );
  });

  it("accepts only canonical task status and priority filters", () => {
    const fake = createFakeServer();
    registerMcpReadTools(fake.server, createHandlers());
    const tasks = fake.registrations.find(
      (item) => item.name === "ega_list_tasks",
    )!;
    const schema = getInputSchema(tasks);

    expect(schema.safeParse({ status: "blocked", priority: "urgent" }).success).toBe(true);
    expect(schema.safeParse({ status: "complete" }).success).toBe(false);
    expect(schema.safeParse({ priority: "critical" }).success).toBe(false);
  });

  it("forwards request-local auth info, request ID, and validated arguments", async () => {
    const fake = createFakeServer();
    const handlers = createHandlers();
    registerMcpReadTools(fake.server, handlers);
    const authInfo = { token: "test-bearer", clientId: "hermes", scopes: [] };
    const context = { requestId: "mcp-request-1" };

    const projects = fake.registrations.find(
      (item) => item.name === "ega_list_projects",
    )!;
    await projects.handler({ limit: 10 }, { authInfo, ...context });
    expect(handlers.listProjects).toHaveBeenCalledWith(
      authInfo,
      { limit: 10 },
      context,
    );

    const capabilities = fake.registrations.find(
      (item) => item.name === "ega_get_capabilities",
    )!;
    await capabilities.handler({}, { authInfo, ...context });
    expect(handlers.getCapabilities).toHaveBeenCalledWith(authInfo, context);

    const task = fake.registrations.find(
      (item) => item.name === "ega_get_task",
    )!;
    await task.handler({ taskId: "550e8400-e29b-41d4-a716-446655440000" }, { authInfo, ...context });
    expect(handlers.getTask).toHaveBeenCalledWith(
      authInfo,
      { taskId: "550e8400-e29b-41d4-a716-446655440000" },
      context,
    );
  });
});


it("validates full timer history output through the real MCP SDK", async () => {
  const session = { id: "aaaaaaaa-0000-4000-8000-000000000001", taskId: "bbbbbbbb-0000-4000-8000-000000000001",
    startedAt: "2026-03-08T00:00:00Z", endedAt: null, durationSeconds: null, taskTitle: "Focus",
    workBlockId: "cccccccc-0000-4000-8000-000000000001", handoffNote: "Continue here",
    projectId: "dddddddd-0000-4000-8000-000000000001", projectName: "Project" };
  const handlers = createHandlers();
  const payload = { ok: true, sessions: [session], count: 1, limit: 25 };
  handlers.listTimerSessions.mockResolvedValue({ content: [], structuredContent: payload });
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "timer-test", version: "1" });
    registerMcpReadTools(server, handlers);
    return server;
  }, { legacy: "reject" });
  const response = await handler.fetch(new Request("https://ega.example.com/api/mcp", {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "ega_list_timer_sessions" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ega_list_timer_sessions", arguments: {},
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } } }),
  }));
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain('"structuredContent"');
  expect(body).toContain('"handoffNote":"Continue here"');
  expect(body).not.toContain('"isError":true');
});

it("accepts optional startedAt, endedAt, and deliveryMode only with valid shapes", () => {
  const fake = createFakeServer();
  registerMcpWriteTools(fake.server, {} as McpWriteToolHandlers);
  const taskId = "550e8400-e29b-41d4-a716-446655440000";
  const sessionId = "660e8400-e29b-41d4-a716-446655440000";
  const operationId = "750e8400-e29b-41d4-a716-446655440000";
  const schemaOf = (name: string) =>
    getInputSchema(fake.registrations.find((item) => item.name === name)!);

  const startSchema = schemaOf("ega_start_timer");
  expect(startSchema.safeParse({
    taskId,
    operationId,
    startedAt: "2026-08-28T09:00:00Z",
  }).success).toBe(true);
  expect(startSchema.safeParse({
    taskId,
    operationId,
    startedAt: "2026-08-28T09:00:00+02:00",
  }).success).toBe(true);
  expect(startSchema.safeParse({
    taskId,
    operationId,
    startedAt: "2026-08-28T09:00:00",
  }).success).toBe(false);
  expect(startSchema.safeParse({ taskId, operationId }).success).toBe(true);

  const stopSchema = schemaOf("ega_stop_timer");
  expect(stopSchema.safeParse({
    sessionId,
    operationId,
    endedAt: "2026-08-28T09:30:00Z",
  }).success).toBe(true);
  expect(stopSchema.safeParse({
    sessionId,
    operationId,
    endedAt: "not-a-timestamp",
  }).success).toBe(false);
  expect(stopSchema.safeParse({ sessionId, operationId }).success).toBe(true);

  const reminderSchema = schemaOf("ega_create_task_reminder");
  expect(reminderSchema.safeParse({
    taskId,
    remindAt: "2026-09-01T09:00:00.000Z",
    operationId,
    deliveryMode: "both",
  }).success).toBe(true);
  expect(reminderSchema.safeParse({
    taskId,
    remindAt: "2026-09-01T09:00:00.000Z",
    operationId,
    deliveryMode: "sms",
  }).success).toBe(false);
  expect(reminderSchema.safeParse({
    taskId,
    remindAt: "2026-09-01T09:00:00.000Z",
    operationId,
  }).success).toBe(true);
});

it("validates full untracked-time output through the real MCP SDK", async () => {
  const handlers = createHandlers();
  const payload = {
    ok: true,
    timezone: "UTC",
    from: "2026-03-09",
    to: "2026-03-09",
    schedule: {
      start: "09:00",
      end: "18:00",
      weekdays: [1, 2, 3, 4, 5],
      workHoursAreDefault: true,
      weekdaysAreDefault: true,
    },
    scheduleNote: "Work hours 09:00-18:00 are defaults; Workdays default to Monday-Friday.",
    minGapMinutes: 15,
    days: [{
      date: "2026-03-09",
      isWorkDay: true,
      trackedMinutes: 60,
      gaps: [{
        startedAt: "2026-03-09T10:00:00.000Z",
        endedAt: "2026-03-09T18:00:00.000Z",
        minutes: 480,
      }],
    }],
    totalUntrackedMinutes: 480,
    timerRunning: true,
    activeTimer: {
      sessionId: "aaaaaaaa-0000-4000-8000-000000000001",
      taskId: "bbbbbbbb-0000-4000-8000-000000000001",
      startedAt: "2026-03-09T09:00:00.000Z",
    },
  };
  handlers.findUntrackedTime.mockResolvedValue({ content: [], structuredContent: payload });
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "untracked-time-test", version: "1" });
    registerMcpReadTools(server, handlers);
    return server;
  }, { legacy: "reject" });
  const response = await handler.fetch(new Request("https://ega.example.com/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": "ega_find_untracked_time",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "ega_find_untracked_time",
        arguments: { from: "2026-03-09", to: "2026-03-09", timezone: "UTC" },
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  }));
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain('"structuredContent"');
  expect(body).toContain('"totalUntrackedMinutes":480');
  expect(body).toContain('"workHoursAreDefault":true');
  expect(body).not.toContain('"isError":true');
});

it("timing tools require offset timestamps and operation ids and exclude planning inputs", () => {
  const fake = createFakeServer();
  registerMcpWriteTools(fake.server, {} as McpWriteToolHandlers);
  for (const [name, idKey] of [["ega_log_timer_session", "taskId"], ["ega_update_timer_session", "sessionId"]]) {
    const registration = fake.registrations.find(item => item.name === name)!;
    const schema = getInputSchema(registration);
    const args = { [idKey]: "550e8400-e29b-41d4-a716-446655440000", startedAt: "2026-08-26T12:00:00Z", endedAt: "2026-08-26T13:00:00+00:00", operationId: "650e8400-e29b-41d4-a716-446655440000" };
    expect(schema.safeParse(args).success).toBe(true);
    expect(schema.safeParse({ ...args, operationId: undefined }).success).toBe(false);
    expect(schema.safeParse({ ...args, startedAt: "2026-08-26T12:00:00" }).success).toBe(false);
    expect(schema.safeParse({ ...args, durationSeconds: 99999 }).success).toBe(false);
    expect(schema.safeParse({ ...args, scheduled_start_at: args.startedAt }).success).toBe(false);
    expect(filterToolsByPermissions([name === "ega_log_timer_session" ? "timer.create" : "timer.update"], true)).toContain(name);
    expect(filterToolsByPermissions(["timer.read"], true)).not.toContain(name);
    expect(filterToolsByPermissions(["timer.create", "timer.update"], false)).not.toContain(name);
  }
});
