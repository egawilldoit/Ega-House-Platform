import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// Module-boundary fakes (test-boundary, transport stays REAL).
//
// `@ega/data-access` is replaced at the external persistence boundary while
// the REAL production transport stack and canonical `@ega/application`
// services run:
// runs: withEgaMcpAuth → createWebMcpHandler → SDK createMcpHandler →
// registerMcpTools registry → audited read/write handlers → tool handlers.
// The factory imports the LEAF module mcp-e2e-mocks.ts (never the harness —
// importing the harness here would re-enter the mocked module graph and
// deadlock ESM evaluation) and read the CURRENT in-memory store at call time,
// so every test gets isolated persistence over one mock module graph. The
// pre-provisioned symbols also keep the graph loadable once the lead integrates
// apps/web/src/lib/mcp/write/{projects,goals,tasks,today,timer}.ts.
// ---------------------------------------------------------------------------
vi.mock("@ega/data-access", async () => {
  const mocks = await import("./mcp-e2e-mocks");
  const actual = await vi.importActual<typeof import("@ega/data-access")>("@ega/data-access");
  return {
    SupabaseWeeklyReviewRepository: actual.SupabaseWeeklyReviewRepository,
    SupabaseWeeklyReviewTaskRepository: actual.SupabaseWeeklyReviewTaskRepository,
    SupabaseExecutionEvidenceRepository: actual.SupabaseExecutionEvidenceRepository,
    SupabaseInboxRepository: mocks.FakeSupabaseInboxRepository,
    SupabaseFrictionRepository: mocks.FakeSupabaseFrictionRepository,
    SupabaseProjectsRepository: mocks.FakeSupabaseProjectsRepository,
    SupabaseTasksRepository: mocks.FakeSupabaseTasksRepository,
    SupabaseGoalsRepository: mocks.FakeSupabaseGoalsRepository,
    SupabaseTodayReadPort: mocks.FakeSupabaseTodayReadPort,
    SupabaseTimeContextRepository: mocks.FakeSupabaseTimeContextRepository,
    SupabaseTimerSessionRepository: mocks.FakeSupabaseTimerSessionRepository,
  };
});

// The production request-state codec has no fallback (getRequestStateSecret
// throws McpRequestStateConfigurationError), so the MRTR round trip requires a
// 32+ byte secret to exist BEFORE the runtime is constructed.
process.env.MCP_REQUEST_STATE_SECRET ??= "mcp-e2e-request-state-secret-0123456789abcdef";

import {
  E2E_MCP_URL,
  OWNER_USER_IDS,
  connectEgaMcpClient,
  createEgaMcpClient,
  createMcpE2eRuntime,
  setCurrentE2eStore,
  type McpE2eRuntime,
} from "./mcp-e2e-harness";

let runtime: McpE2eRuntime;

beforeEach(() => {
  runtime = createMcpE2eRuntime();
});

afterEach(() => {
  setCurrentE2eStore(undefined);
});

function toolNames(tools: Array<{ name: string }>): string[] {
  return tools.map((tool) => tool.name);
}

function clearCompletedMutationCount(): number {
  return runtime.store.mutations.filter(
    (mutation) =>
      mutation.table === "tasks"
      && mutation.op === "update"
      && mutation.patch?.planned_for_date === null,
  ).length;
}

function seededTasks(): Array<Record<string, unknown>> {
  return runtime.store.tables.get("tasks") ?? [];
}

function textPayload(result: { content: Array<{ type: string; text?: string }> }): Record<string, unknown> {
  const text = result.content.find((item) => item.type === "text")?.text;
  if (!text) throw new Error("MCP tool result did not include a text payload.");
  return JSON.parse(text) as Record<string, unknown>;
}

describe("MCP v2 real client E2E over the production route", () => {
  it("rejects the official SDK legacy default and accepts the pinned modern client", async () => {
    const legacy = createEgaMcpClient(runtime.runtime, "ro-token", { protocolMode: "legacy" });
    await expect(legacy.client.connect(legacy.transport)).rejects.toThrow();
    await legacy.client.close().catch(() => undefined);

    const modern = await connectEgaMcpClient(runtime.runtime, "ro-token");
    await modern.close();
  });

  it("modern read calls return every registered output contract and persist audit events", async () => {
    const project = runtime.store.seed("projects", {
      owner_user_id: OWNER_USER_IDS.readOnly,
      name: "Contract Project",
      slug: "contract-project",
      description: null,
    });
    const task = runtime.store.seed("tasks", {
      owner_user_id: OWNER_USER_IDS.readOnly,
      project_id: project.id,
      title: "Contract Task",
      status: "todo",
      priority: "medium",
    });

    const session = runtime.store.seed("task_sessions", {
      owner_user_id: OWNER_USER_IDS.readOnly, task_id: task.id,
      started_at: "2026-08-28T10:00:00.000Z", ended_at: null, duration_seconds: null,
      work_block_id: randomUUID(), handoff_note: "Continue here",
    });

    const { client, close } = await connectEgaMcpClient(runtime.runtime, "ro-token");
    try {
      const calls = [
        ["ega_get_capabilities", {}],
        ["ega_list_projects", {}],
        ["ega_list_goals", {}],
        ["ega_list_tasks", {}],
        ["ega_get_task", { taskId: task.id }],
        ["ega_get_today_plan", { date: "2026-08-28" }],
        ["ega_list_timer_sessions", {}],
        ["ega_find_untracked_time", { from: "2026-08-28", to: "2026-08-28", timezone: "UTC" }],
        ["ega_get_weekly_review", { weekOf: "2026-08-28", timezone: "UTC" }],
      ] as const;

      for (const [name, args] of calls) {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, `${name} should succeed`).toBeFalsy();
        expect(result.structuredContent, `${name} should have structuredContent`).toMatchObject({ ok: true });
        if (name === "ega_list_timer_sessions") {
          expect(result.structuredContent).toMatchObject({ sessions: [{ id: session.id,
            taskId: task.id, taskTitle: "Contract Task", durationSeconds: null,
            workBlockId: session.work_block_id, handoffNote: "Continue here",
            projectId: project.id, projectName: "Contract Project" }], count: 1 });
        }
        if (name === "ega_find_untracked_time") {
          expect(result.structuredContent).toMatchObject({
            timezone: "UTC",
            from: "2026-08-28",
            to: "2026-08-28",
            schedule: { start: "09:00", end: "18:00", weekdays: [1, 2, 3, 4, 5], workHoursAreDefault: true, weekdaysAreDefault: true },
            totalUntrackedMinutes: 60,
            timerRunning: true,
            activeTimer: { sessionId: session.id, taskId: task.id, startedAt: "2026-08-28T10:00:00.000Z" },
            days: [{
              date: "2026-08-28",
              isWorkDay: true,
              trackedMinutes: 480,
              gaps: [{ startedAt: "2026-08-28T09:00:00.000Z", endedAt: "2026-08-28T10:00:00.000Z", minutes: 60 }],
            }],
          });
        }
        if (name === "ega_get_today_plan") {
          expect(result.structuredContent).toMatchObject({
            today: "2026-08-28",
            dailySchedule: { blocks: [], assignments: [], projected: true },
            budgets: null,
          });
        }
      }

      expect(runtime.store.auditEvents.map((event) => event.toolName)).toEqual(calls.map(([name]) => name));
      expect(runtime.store.tables.get("agent_integration_events")).toHaveLength(calls.length);
    } finally {
      await close();
    }
  });

  it("read-only principal: real client negotiates, lists reads, and every write attempt is refused", async () => {
    runtime.store.seed("projects", {
      owner_user_id: OWNER_USER_IDS.readOnly,
      name: "Alpha",
      slug: "alpha",
      description: null,
    });

    const { client, transport, close } = await connectEgaMcpClient(runtime.runtime, "ro-token");
    try {
      expect(client.getProtocolEra()).toBe("modern");
      expect(client.getServerVersion()).toMatchObject({ name: "ega-house", version: "0.1.0" });
      expect(transport.sessionId).toBeUndefined();

      const { tools } = await client.listTools();
      const names = toolNames(tools);
      expect(names).toContain("ega_list_projects");
      expect(names).toContain("ega_get_today_plan");
      expect(names).toContain("ega_list_timer_sessions");
      expect(names).toContain("ega_find_untracked_time");

      // Per-tool registration: read_only must not be advertised any write tool,
      // so the refusal is the protocol-level "Tool not found" error.
      await expect(
        client.callTool({
          name: "ega_create_project",
          arguments: { name: "Nope", operationId: randomUUID() },
        }),
      ).rejects.toThrow(/not found/i);
      expect(runtime.store.tables.get("projects")).toHaveLength(1);

      const listed = await client.callTool({ name: "ega_list_projects", arguments: {} });
      expect(listed.structuredContent).toMatchObject({ ok: true, count: 1 });
      const projects = (listed.structuredContent as { projects: Array<{ name: string }> }).projects;
      expect(projects[0]?.name).toBe("Alpha");
    } finally {
      await close();
    }
  });

  it("read-only discovery contract: tools/list exposes no write tools", async () => {
    const { client, close } = await connectEgaMcpClient(runtime.runtime, "ro-token");
    try {
      const { tools } = await client.listTools();
      const names = toolNames(tools);
      expect(names).not.toContain("ega_create_project");
      expect(names).not.toContain("ega_clear_completed_today");
    } finally {
      await close();
    }
  });

  it("partial grant discovery exposes only permitted writes", async () => {
    runtime.store.seed("projects", {
      owner_user_id: OWNER_USER_IDS.taskManager,
      name: "TM Project",
      slug: "tm-project",
      description: null,
    });

    const { client, close } = await connectEgaMcpClient(runtime.runtime, "tm-token");
    try {
      const { tools } = await client.listTools();
      expect(toolNames(tools)).not.toContain("ega_create_project");
      expect(runtime.store.tables.get("projects")).toHaveLength(1);

      // The same principal CAN write tasks: grant-scoped enforcement, not a blanket block.
      const projectId = (runtime.store.tables.get("projects") ?? [])[0]?.id as string;
      const allowed = await client.callTool({
        name: "ega_create_task",
        arguments: { title: "TM Task", projectId, operationId: randomUUID() },
      });
      expect(allowed.structuredContent).toMatchObject({ ok: true });
      expect(seededTasks()).toHaveLength(1);
    } finally {
      await close();
    }
  });

  it("workspace manager: real client performs project, task, today, and timer writes", async () => {
    const { client, close } = await connectEgaMcpClient(runtime.runtime, "wm-token");
    try {
      const { tools } = await client.listTools();
      const names = toolNames(tools);
      for (const writeTool of [
        "ega_create_project",
        "ega_create_task",
        "ega_plan_task_for_today",
        "ega_start_timer",
        "ega_stop_timer",
        "ega_clear_completed_today",
      ]) {
        expect(names).toContain(writeTool);
      }

      const created = await client.callTool({
        name: "ega_create_project",
        arguments: { name: "E2E Project", operationId: randomUUID() },
      });
      expect(created.structuredContent).toMatchObject({ ok: true });
      const project = (created.structuredContent as { project: { id: string; slug: string } }).project;
      expect(project.slug).toBe("e2e-project");

      const createTaskArgs = {
        title: "Write E2E",
        projectId: project.id,
        operationId: randomUUID(),
        schedule: {
          start: "2026-08-28T10:00",
          end: "2026-08-28T10:30",
          timezone: "UTC",
          calendarReminderMinutes: 15,
        },
      };
      const task = await client.callTool({ name: "ega_create_task", arguments: createTaskArgs });
      expect(task.structuredContent).toMatchObject({ ok: true });
      const taskId = (task.structuredContent as { task: { id: string } }).task.id;
      expect(seededTasks()).toHaveLength(1);
      expect(seededTasks()[0]).toMatchObject({
        scheduled_start_at: "2026-08-28T10:00:00.000Z",
        scheduled_end_at: "2026-08-28T10:30:00.000Z",
        calendar_sync_enabled: true,
        calendar_reminder_minutes: 15,
      });
      const changeOnRetry = await client.callTool({
        name: "ega_create_task",
        arguments: { ...createTaskArgs, schedule: { ...createTaskArgs.schedule, end: "2026-08-28T11:00" } },
      });
      expect(changeOnRetry.structuredContent).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
      expect(seededTasks()).toHaveLength(1);

      const planned = await client.callTool({
        name: "ega_plan_task_for_today",
        arguments: { taskId, date: "2026-08-28", operationId: randomUUID() },
      });
      expect(planned.structuredContent).toMatchObject({ ok: true });
      expect(seededTasks()[0]?.planned_for_date).toBe("2026-08-28");

      const started = await client.callTool({
        name: "ega_start_timer",
        arguments: { taskId, operationId: randomUUID() },
      });
      expect(started.structuredContent).toMatchObject({ ok: true });
      const sessionId = (started.structuredContent as { session: { id: string } }).session.id;

      const stopped = await client.callTool({
        name: "ega_stop_timer",
        arguments: { sessionId, handoffNote: " Resume here ", operationId: randomUUID() },
      });
      expect(stopped.structuredContent).toMatchObject({ ok: true });
      const sessions = runtime.store.tables.get("task_sessions") ?? [];
      expect(sessions[0]?.ended_at).not.toBeNull();
      expect(sessions[0]?.handoff_note).toBe("Resume here");
      expect(sessions[0]?.duration_seconds).toBeGreaterThanOrEqual(0);
    } finally {
      await close();
    }
  });

  it("logs and corrects actual sessions with receipt replay while preserving all planning state", async () => {
    const owner = OWNER_USER_IDS.workspaceManager;
    const task = runtime.store.seed("tasks", { owner_user_id: owner, title: "Retroactive work", status: "review",
      scheduled_start_at: "2026-08-28T10:00:00Z", scheduled_end_at: "2026-08-28T11:00:00Z" });
    runtime.store.seed("task_sessions", { owner_user_id: owner, task_id: task.id, started_at: "2026-08-28T12:00:00Z", ended_at: null });
    const block = runtime.store.seed("daily_work_blocks", { owner_user_id: owner, starts_at: "10:00", ends_at: "11:00" });
    runtime.store.seed("daily_work_block_tasks", { owner_user_id: owner, block_id: block.id, task_id: task.id });
    runtime.store.seed("routine_blocks", { owner_user_id: owner, title: "Planned focus" });
    const planningTables = ["tasks", "daily_work_blocks", "daily_work_block_tasks", "routine_blocks"];
    const before = planningTables.map(table => structuredClone(runtime.store.tables.get(table)));
    const { client, close } = await connectEgaMcpClient(runtime.runtime, "wm-token");
    try {
      const args = { taskId: task.id, startedAt: "2026-08-26T23:30:00Z", endedAt: "2026-08-27T00:30:00Z",
        timezone: "UTC", handoffNote: " next step ", operationId: randomUUID() };
      const logged = await client.callTool({ name: "ega_log_timer_session", arguments: args });
      expect(logged.structuredContent).toMatchObject({ ok: true, session: { durationSeconds: 1800, handoffNote: "next step" } });
      const replay = await client.callTool({ name: "ega_log_timer_session", arguments: args });
      expect(replay.structuredContent).toEqual(logged.structuredContent);
      const rows = runtime.store.tables.get("task_sessions") ?? [];
      expect(rows).toHaveLength(3);
      expect(rows.filter(row => row.mcp_operation_id === args.operationId)).toHaveLength(1);
      const id = (logged.structuredContent as { session: { id: string } }).session.id;
      const updateArgs = { sessionId: id, startedAt: "2026-08-26T23:00:00Z", endedAt: "2026-08-26T23:45:00Z", handoffNote: " corrected ", operationId: randomUUID() };
      const updated = await client.callTool({ name: "ega_update_timer_session", arguments: updateArgs });
      expect(updated.structuredContent).toMatchObject({ ok: true, session: { id, durationSeconds: 2700, handoffNote: "corrected" } });
      const updateReplay = await client.callTool({ name: "ega_update_timer_session", arguments: updateArgs });
      expect(updateReplay.structuredContent).toEqual(updated.structuredContent);
      expect(rows.find(row => row.id === id)).toMatchObject({ duration_seconds: 2700, handoff_note: "corrected" });
      expect(rows[0].ended_at).toBeNull();
      expect(planningTables.map(table => runtime.store.tables.get(table))).toEqual(before);
      expect(runtime.store.mutations.filter(mutation => planningTables.includes(mutation.table))).toEqual([]);
    } finally { await close(); }
    const readOnly = await connectEgaMcpClient(runtime.runtime, "ro-token");
    try {
      for (const name of ["ega_log_timer_session", "ega_update_timer_session"]) {
        await expect(readOnly.client.callTool({ name, arguments: { operationId: randomUUID() } })).rejects.toThrow(/not found/i);
      }
    } finally { await readOnly.close(); }
  });

  it("MRTR accept: input_required → elicitation → retry echoes requestState → single mutation", async () => {
    runtime.store.seed("tasks", {
      owner_user_id: OWNER_USER_IDS.workspaceManager,
      title: "Done A",
      status: "completed",
      planned_for_date: "2026-08-28",
    });
    runtime.store.seed("tasks", {
      owner_user_id: OWNER_USER_IDS.workspaceManager,
      title: "Done B",
      status: "completed",
      planned_for_date: "2026-08-28",
    });

    const { client, elicitationLog, close } = await connectEgaMcpClient(runtime.runtime, "wm-token", {
      elicitationAction: "accept",
    });
    try {
      const operationId = randomUUID();
      const result = await client.callTool({
        name: "ega_clear_completed_today",
        arguments: { date: "2026-08-28", operationId },
      });

      expect(result.isError).toBeFalsy();
      expect(textPayload(result)).toMatchObject({ ok: true, clearedCount: 2 });
      // The SDK fulfilled exactly one embedded elicitation round.
      expect(elicitationLog.requests).toHaveLength(1);
      // Exactly ONE mutation round on tasks, covering both seeded rows.
      expect(clearCompletedMutationCount()).toBe(1);
      const rows = seededTasks();
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row.planned_for_date).toBeNull();
      // Idempotency ledger: exactly one claim and one stored result for the operationId.
      const claims = runtime.store.rpcCalls.filter(
        (call) => call.fn === "mcp_claim_mutation_receipt" && call.args.p_operation_id === operationId,
      );
      expect(claims).toHaveLength(1);
      const ledgerEntry = runtime.store.ledger.get(`ega_clear_completed_today:${operationId}`);
      expect(ledgerEntry?.resultPayload).toMatchObject({ ok: true, clearedCount: 2 });
    } finally {
      await close();
    }
  });

  it("MRTR decline: elicitation refusal surfaces an error with zero mutations", async () => {
    runtime.store.seed("tasks", {
      owner_user_id: OWNER_USER_IDS.workspaceManager,
      title: "Done C",
      status: "completed",
      planned_for_date: "2026-08-28",
    });

    const { client, elicitationLog, close } = await connectEgaMcpClient(runtime.runtime, "wm-token", {
      elicitationAction: "decline",
    });
    try {
      const operationId = randomUUID();
      const result = await client.callTool({
        name: "ega_clear_completed_today",
        arguments: { date: "2026-08-28", operationId },
      });

      expect(elicitationLog.requests).toHaveLength(1);
      expect(textPayload(result)).not.toMatchObject({ clearedCount: 1 });
      expect(clearCompletedMutationCount()).toBe(0);
      for (const row of seededTasks()) expect(row.planned_for_date).toBe("2026-08-28");
      const stored = runtime.store.ledger.get(`ega_clear_completed_today:${operationId}`);
      expect(stored?.resultPayload).toBeUndefined();
    } finally {
      await close();
    }
  });

  it("security: revoked token gets 403 from the auth wrapper and the real client cannot connect", async () => {
    const raw = await runtime.runtime.POST(
      new Request(E2E_MCP_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: "Bearer revoked-token",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    expect(raw.status).toBe(403);
    expect(raw.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    await expect(raw.json()).resolves.toMatchObject({ error: "insufficient_scope" });

    const { client, transport } = createEgaMcpClient(runtime.runtime, "revoked-token");
    await expect(client.connect(transport)).rejects.toThrow();
  });

  it("duplicate operationId: replay returns the stored result with a single effect; changed args conflict", async () => {
    const { client, close } = await connectEgaMcpClient(runtime.runtime, "wm-token");
    try {
      const operationId = randomUUID();
      const first = await client.callTool({
        name: "ega_create_project",
        arguments: { name: "Idempotent", operationId },
      });
      expect(first.structuredContent).toMatchObject({ ok: true });

      const second = await client.callTool({
        name: "ega_create_project",
        arguments: { name: "Idempotent", operationId },
      });
      expect(second.structuredContent).toEqual(first.structuredContent);
      expect(runtime.store.tables.get("projects")).toHaveLength(1);
      expect(runtime.store.mutations.filter((mutation) => mutation.table === "projects" && mutation.op === "insert")).toHaveLength(1);

      const conflict = await client.callTool({
        name: "ega_create_project",
        arguments: { name: "Different", operationId },
      });
      expect(conflict.isError).toBe(true);
      expect(conflict.structuredContent).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
      expect(runtime.store.tables.get("projects")).toHaveLength(1);
      expect(runtime.store.mutations.filter((mutation) => mutation.table === "projects" && mutation.op === "insert")).toHaveLength(1);
    } finally {
      await close();
    }
  });
});
