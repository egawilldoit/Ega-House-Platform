import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.MCP_REQUEST_STATE_SECRET ??= "today-plan-tools-test-secret-0123456789ab";

import {
  addTodayMeeting,
  applyTodayPlanChanges,
  changeWorkBlockStatus,
  getDailySchedule,
  previewTodayPlanChanges,
  resolveTimeContext,
} from "@ega/application";
import { SupabaseTasksRepository, SupabaseTodayReadPort } from "@ega/data-access";

import { createMcpAuthInfo } from "@/lib/mcp/auth-info";
import { createFakeSupabaseClient, createMcpE2eStore } from "@/lib/mcp/mcp-e2e-mocks";
import type { McpPrincipal } from "@/lib/mcp/principal";
import { createRequestStateCodec, getRequestStateSecret } from "@/lib/mcp/request-state";
import { createMcpWriteToolHandlers } from "@/lib/mcp/write-tool-handlers";

vi.mock("@ega/application", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ega/application")>();
  return {
    ...actual,
    previewTodayPlanChanges: vi.fn(),
    applyTodayPlanChanges: vi.fn(),
    changeWorkBlockStatus: vi.fn(),
    addTodayMeeting: vi.fn(),
    getDailySchedule: vi.fn(),
    resolveTimeContext: vi.fn(),
  };
});

vi.mock("@ega/data-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ega/data-access")>();
  return {
    ...actual,
    SupabaseTodayReadPort: vi.fn().mockImplementation(function () {
      return { marker: "today-port" };
    }),
    SupabaseTimeContextRepository: vi.fn().mockImplementation(function () {
      return { marker: "time-context" };
    }),
    SupabaseTasksRepository: vi.fn().mockImplementation(function () {
      return { marker: "tasks-repository" };
    }),
  };
});

const OWNER = "00000000-0000-0000-0000-000000000001";
const DATE = "2026-08-28";
const BLOCK_ID = "55555555-5555-4555-8555-555555555555";

function principal(permissions: McpPrincipal["permissions"]): McpPrincipal {
  return {
    ownerUserId: OWNER,
    oauthClientId: "hermes-client",
    grantId: "10000000-0000-0000-0000-000000000001",
    permissionProfile: "workspace_manager",
    permissionsVersion: 1,
    permissions,
  };
}

const AUTH = createMcpAuthInfo("token", principal(["today.read", "today.update"]));
const READ_ONLY_AUTH = createMcpAuthInfo("token", principal(["today.read"]));

const PREVIEW = {
  date: DATE,
  timezone: "UTC",
  stays: [{ taskId: "task-stay", title: "Stay", status: "todo", priority: "medium", estimateMinutes: 30, blockId: null }],
  moves: [{ action: "add", taskId: "task-add", title: "Add me", status: "todo", priority: "high", estimateMinutes: 45 }],
  conflicts: [],
  summary: {
    staysCount: 1, addsCount: 1, removesCount: 0, blockMovesCount: 0, conflictCount: 0,
    currentEstimateMinutes: 30, projectedEstimateMinutes: 75, availableBlockMinutes: 360,
  },
  planFingerprint: "a".repeat(64),
};

function setup() {
  const store = createMcpE2eStore();
  const client = createFakeSupabaseClient(store, "token");
  const handlers = createMcpWriteToolHandlers(
    { createUserClient: () => client },
    true,
    "https://ega.example.com/api/mcp",
  );
  return { store, client, handlers };
}

async function decodeState(token: string) {
  const codec = createRequestStateCodec({ key: getRequestStateSecret() });
  return codec.verify(token);
}

describe("ega_apply_today_plan MRTR lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveTimeContext).mockResolvedValue({
      ok: true,
      data: { timezone: "UTC", localDate: DATE },
    } as never);
    vi.mocked(previewTodayPlanChanges).mockResolvedValue({ ok: true, data: PREVIEW } as never);
    vi.mocked(applyTodayPlanChanges).mockResolvedValue({
      ok: true,
      data: {
        date: DATE,
        applied: { addedTaskIds: ["task-add"], removedTaskIds: [], blockAssignments: [] },
        skippedTaskIds: [],
      },
    } as never);
  });

  it("round 1 previews and returns input_required with zero applies", async () => {
    const { handlers } = setup();
    const operationId = randomUUID();
    const result = await handlers.applyTodayPlan(AUTH, {
      date: DATE,
      addTaskIds: ["task-add"],
      operationId,
    }, { mcpReq: {} });

    expect(previewTodayPlanChanges).toHaveBeenCalledTimes(1);
    expect(applyTodayPlanChanges).not.toHaveBeenCalled();
    expect(result).toMatchObject({ resultType: "input_required" });
    const state = (result as unknown as { requestState: string }).requestState;
    expect(typeof state).toBe("string");
    const payload = await decodeState(state) as unknown as Record<string, unknown>;
    expect(payload).toMatchObject({
      tool: "ega_apply_today_plan",
      operationId,
      phase: "confirm_apply_today_plan",
      targetDate: DATE,
      planFingerprint: PREVIEW.planFingerprint,
    });
  });

  it("round 2 refuses to apply when the previewed plan fingerprint drifted", async () => {
    const { handlers } = setup();
    const operationId = randomUUID();
    // Omitted changes means round 2 rebuilds the plan from current state.
    const input = { date: DATE, useSuggestedProposal: true, operationId };
    const round1 = await handlers.applyTodayPlan(AUTH, input, { mcpReq: {} });
    const payload = await decodeState((round1 as unknown as { requestState: string }).requestState);
    const drifted = { ...PREVIEW, planFingerprint: "b".repeat(64) };
    vi.mocked(previewTodayPlanChanges).mockResolvedValue({ ok: true, data: drifted } as never);
    const ctx = {
      mcpReq: {
        requestState: () => payload,
        inputResponses: { confirm: { action: "accept", content: { confirm: true } } },
      },
    };

    const result = await handlers.applyTodayPlan(AUTH, input, ctx);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", message: "Today plan changed since preview; preview again before applying." },
    });
    // Zero mutations: the canonical apply is never reached.
    expect(applyTodayPlanChanges).not.toHaveBeenCalled();
  });

  it("round 2 with verified state applies once and replays idempotently", async () => {
    const { handlers } = setup();
    const operationId = randomUUID();
    const input = { date: DATE, addTaskIds: ["task-add"], operationId };
    const round1 = await handlers.applyTodayPlan(AUTH, input, { mcpReq: {} });
    const payload = await decodeState((round1 as unknown as { requestState: string }).requestState);
    const ctx = {
      mcpReq: {
        requestState: () => payload,
        inputResponses: { confirm: { action: "accept", content: { confirm: true } } },
      },
    };

    const applied = await handlers.applyTodayPlan(AUTH, input, ctx);
    expect(applied.isError).toBeFalsy();
    expect(applied.structuredContent).toMatchObject({ ok: true, date: DATE });
    expect(applyTodayPlanChanges).toHaveBeenCalledTimes(1);

    const replay = await handlers.applyTodayPlan(AUTH, input, ctx);
    expect(replay.structuredContent).toEqual(applied.structuredContent);
    expect(applyTodayPlanChanges).toHaveBeenCalledTimes(1);
  });

  it("tampered requestState fails closed with zero applies", async () => {
    const { handlers } = setup();
    const operationId = randomUUID();
    const input = { date: DATE, addTaskIds: ["task-add"], operationId };
    const round1 = await handlers.applyTodayPlan(AUTH, input, { mcpReq: {} });
    const payload = await decodeState((round1 as unknown as { requestState: string }).requestState) as Record<string, unknown>;
    const tampered = { ...(payload as Record<string, unknown>), operationId: randomUUID() };
    const ctx = {
      mcpReq: {
        requestState: () => tampered,
        inputResponses: { confirm: { action: "accept", content: { confirm: true } } },
      },
    };

    const result = await handlers.applyTodayPlan(AUTH, input, ctx);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    expect(applyTodayPlanChanges).not.toHaveBeenCalled();
  });

  it("declined confirmation applies nothing", async () => {
    const { handlers } = setup();
    const operationId = randomUUID();
    const input = { date: DATE, addTaskIds: ["task-add"], operationId };
    const round1 = await handlers.applyTodayPlan(AUTH, input, { mcpReq: {} });
    const payload = await decodeState((round1 as unknown as { requestState: string }).requestState);
    const ctx = {
      mcpReq: {
        requestState: () => payload,
        inputResponses: { confirm: { action: "decline", content: {} } },
      },
    };

    const result = await handlers.applyTodayPlan(AUTH, input, ctx);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: false, error: { code: "CONFIRMATION_DECLINED" } });
    expect(applyTodayPlanChanges).not.toHaveBeenCalled();
  });

  it("stale fingerprint surfaces CONFLICT from the canonical apply", async () => {
    vi.mocked(applyTodayPlanChanges).mockResolvedValue({
      ok: false,
      errorMessage: "Today plan changed since preview; preview again before applying.",
      code: "conflict",
    } as never);
    const { handlers } = setup();
    const operationId = randomUUID();
    const input = { date: DATE, addTaskIds: ["task-add"], expectedPlanFingerprint: "b".repeat(64), operationId };
    const round1 = await handlers.applyTodayPlan(AUTH, input, { mcpReq: {} });
    const payload = await decodeState((round1 as unknown as { requestState: string }).requestState);
    const ctx = {
      mcpReq: {
        requestState: () => payload,
        inputResponses: { confirm: { action: "accept", content: { confirm: true } } },
      },
    };

    const result = await handlers.applyTodayPlan(AUTH, input, ctx);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });

  it("read-only grant is denied before preview or apply", async () => {
    const { handlers } = setup();
    const result = await handlers.applyTodayPlan(READ_ONLY_AUTH, {
      date: DATE,
      operationId: randomUUID(),
    }, { mcpReq: {} });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
    expect(previewTodayPlanChanges).not.toHaveBeenCalled();
    expect(applyTodayPlanChanges).not.toHaveBeenCalled();
  });
});

describe("ega_update_today_work_block_status and ega_add_today_meeting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveTimeContext).mockResolvedValue({
      ok: true,
      data: { timezone: "UTC", localDate: DATE },
    } as never);
    vi.mocked(getDailySchedule).mockResolvedValue({
      ok: true,
      data: { blocks: [{ id: BLOCK_ID, routineBlockId: null, title: "Core" }], assignments: [], projected: false },
    } as never);
    vi.mocked(changeWorkBlockStatus).mockResolvedValue({ ok: true, data: undefined } as never);
    vi.mocked(addTodayMeeting).mockResolvedValue({
      ok: true,
      data: { id: "meeting-1", title: "Sync" },
    } as never);
  });

  it("rejects completing a block while a timer runs on it", async () => {
    const { handlers, store } = setup();
    store.seed("task_sessions", {
      owner_user_id: OWNER,
      work_block_id: BLOCK_ID,
      ended_at: null,
    });

    const result = await handlers.updateTodayWorkBlockStatus(AUTH, {
      date: DATE,
      blockId: BLOCK_ID,
      status: "completed",
      operationId: randomUUID(),
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", message: "Stop the active timer on this work block first." },
    });
    expect(changeWorkBlockStatus).not.toHaveBeenCalled();
  });

  it("activating a block does not run the timer guard", async () => {
    const { handlers, store } = setup();
    store.seed("task_sessions", {
      owner_user_id: OWNER,
      work_block_id: BLOCK_ID,
      ended_at: null,
    });

    const result = await handlers.updateTodayWorkBlockStatus(AUTH, {
      date: DATE,
      blockId: BLOCK_ID,
      status: "active",
      operationId: randomUUID(),
    });
    expect(result.isError).toBeFalsy();
    expect(changeWorkBlockStatus).toHaveBeenCalledWith(
      { userId: OWNER },
      expect.objectContaining({ marker: "today-port" }),
      expect.objectContaining({ blockId: BLOCK_ID, status: "active", date: DATE }),
    );
  });

  it("adds a Today meeting through the canonical use case", async () => {
    const { handlers } = setup();
    const result = await handlers.addTodayMeeting(AUTH, {
      date: DATE,
      timezone: "UTC",
      title: "Sync",
      startLocalTime: "10:00",
      endLocalTime: "10:30",
      operationId: randomUUID(),
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ ok: true });
    expect(addTodayMeeting).toHaveBeenCalledWith(
      { userId: OWNER },
      expect.objectContaining({ marker: "today-port" }),
      expect.objectContaining({ title: "Sync", startLocalTime: "10:00", endLocalTime: "10:30" }),
    );
    expect(SupabaseTodayReadPort).toHaveBeenCalled();
    expect(SupabaseTasksRepository).not.toHaveBeenCalled();
  });
});
