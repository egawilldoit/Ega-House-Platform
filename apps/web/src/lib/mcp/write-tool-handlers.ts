import { writeWeeklyReview } from "./weekly-review";
import { createAuthenticatedActor, createInboxItem, resolveTimeContext } from "@ega/application";
import { SupabaseInboxRepository, SupabaseTimeContextRepository } from "@ega/data-access";
import type { SaveWeeklyReviewInput } from "@ega/application/weekly-review/save";
import { SupabaseCalendarTaskStatusRepository } from "@ega/data-access/calendar/task-status";
import { createHash } from "node:crypto";
import { canonicalExpenseCreatePayload, parseCreateExpenseInput } from "@ega/domain/expenses";
import type { MoneyExpenseBatchInput, MoneyMonthlySummary } from "./money/purchase-input";
import type { McpCreateTaskInput, McpUpdateTaskInput } from "./server";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ExpenseCategory } from "@ega/domain/expenses";
import { defaultCountsInDaily } from "@ega/domain/money";

import type { McpDatabase } from "@/lib/mcp/mcp-database.types";
import {
  acceptedContent,
  inputRequired,
} from "@modelcontextprotocol/server";
import {
  canonicalMutationFingerprint,
  claimMcpMutation,
  failMcpMutation,
  storeMcpMutationResult,
} from "@/lib/mcp/mutation-idempotency";
import {
  assertVerifiedMcpMutationState,
  McpMutationStateError,
  mintMcpMutationState,
  type McpMutationBinding,
} from "@/lib/mcp/mrtr-binding";
import {
  createRequestStateCodec,
  getRequestStateSecret,
  McpRequestStateConfigurationError,
} from "@/lib/mcp/request-state";
import {
  createGoal,
  unarchiveGoal,
  updateGoalHealth,
  updateGoalNextStep,
  updateGoalStatus,
  archiveGoal,
} from "@/lib/mcp/write/goals";
import { applyTodayPlanSemanticInput, createMcpTodayWriteHandlers, type McpApplyTodayPlanInput, type McpTodayBlockAssignmentInput } from "@/lib/mcp/write/today";
import {
  archiveProject,
  createProject,
  unarchiveProject,
  updateProjectStatus,
} from "@/lib/mcp/write/projects";
import { createTaskMcpWriteHandlers } from "@/lib/mcp/write/tasks";
import { createMcpTimerModuleHandlers, type McpTimerStartInput, type McpTimerLogInput, type McpTimerUpdateInput } from "@/lib/mcp/write/timer";
import { createMcpPersonalOpsWriteHandlers } from "@/lib/mcp/write/personal-ops";
import { createMcpMoneyHandlers } from "@/lib/mcp/money/handlers";
import { createMcpObligationWriteHandlers } from "@/lib/mcp/write/obligations";
import { createMcpObligationPaymentWriteHandlers } from "@/lib/mcp/write/obligation-payments";
import {
  McpToolAuthorizationError,
  requireMcpPermission,
} from "@/lib/mcp/tool-authorization";
import { z } from "zod-v4";

export type McpWriteToolDependencies = {
  createUserClient: (accessToken: string) => SupabaseClient<McpDatabase>;
};

type ToolErrorPayload = {
  ok: false;
  error: { code: string; message: string };
};

function resultFromPayload(payload: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function inProgressMutationResult(): CallToolResult {
  return {
    ...resultFromPayload({
      ok: false,
      error: {
        code: "IN_PROGRESS",
        message: "This operation is already executing; retry shortly.",
      },
    }),
    isError: true,
  };
}

function errorResult(error: unknown): CallToolResult {
  let payload: ToolErrorPayload;
  if (error instanceof McpToolAuthorizationError) {
    payload = { ok: false, error: { code: error.code, message: error.message } };
  } else if (error instanceof McpMutationStateError) {
    payload = {
      ok: false,
      error: { code: "INVALID_ARGUMENT", message: "MCP confirmation state is missing, invalid, or expired." },
    };
  } else if (error instanceof McpRequestStateConfigurationError) {
    payload = {
      ok: false,
      error: { code: "DEPENDENCY_UNAVAILABLE", message: "EGA MCP confirmation signing is not configured." },
    };
  } else if (error instanceof Error && error.message.includes("writes are disabled")) {
    payload = { ok: false, error: { code: "WRITES_DISABLED", message: error.message } };
  } else if (error instanceof Error && error.message.startsWith("Failed to")) {
    payload = { ok: false, error: { code: "DEPENDENCY_UNAVAILABLE", message: "EGA House data is temporarily unavailable." } };
  } else {
    payload = { ok: false, error: { code: "INTERNAL_ERROR", message: "The MCP tool could not complete the request." } };
  }
  return { ...resultFromPayload(payload as unknown as Record<string, unknown>), isError: true };
}

function assertWritesEnabled(writesEnabled: boolean) {
  if (!writesEnabled) throw new Error("MCP writes are disabled by server configuration (MCP_WRITES_ENABLED).");
}

type McpRequestView = {
  inputResponses?: unknown;
  requestState?: <T>() => T | undefined;
};

function requestViewOf(ctx: unknown): McpRequestView | undefined {
  const view = (ctx as { mcpReq?: McpRequestView } | undefined)?.mcpReq;
  return view ?? undefined;
}

const CONFIRMATION_SCHEMA = z.object({ confirm: z.boolean() });

/**
 * Receipt normalization matching the domain's canonical create payload:
 * equivalent timestamp spellings hash equally, and text is trimmed so a retry
 * with incidental whitespace is not misreported as a changed purchase.
 */
function canonicalReceiptInstant(value: string): unknown {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value;
}

function canonicalReceiptText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Exclusive-execution wrapper (A1 contract):
 * CLAIM_GRANTED → mutate → store with claim token; handler-reported errors and
 * thrown errors mark FAILED_FINAL so the row is re-claimable; IN_PROGRESS and
 * REPLAY and CONFLICT never mutate. Ledger failures throw (fail closed).
 */

async function withExclusiveMutation(
  client: SupabaseClient<McpDatabase>,
  toolName: string,
  operationId: string,
  semanticInput: Record<string, unknown>,
  mutate: () => Promise<CallToolResult>,
  compatibilityInputs: readonly Record<string, unknown>[] = [],
): Promise<CallToolResult> {
  const fingerprint = canonicalMutationFingerprint(toolName, semanticInput);
  const claim = await claimMcpMutation(client, toolName, operationId, fingerprint);
  if (claim.outcome === "IN_PROGRESS") {
    return inProgressMutationResult();
  }
  if (claim.outcome === "REPLAY") {
    return resultFromPayload(claim.result);
  }
  if (claim.outcome === "CONFLICT") {
    // A conflict can be a genuinely changed request or a pre-change receipt
    // that normalized an omitted field differently. Compatibility fingerprints
    // only look up an existing receipt; they never claim or mutate, so a
    // request that matches no retained receipt still reports CONFLICT.
    for (const input of compatibilityInputs) {
      const legacyFingerprint = canonicalMutationFingerprint(toolName, input);
      if (legacyFingerprint === fingerprint) continue;
      const legacy = await claimMcpMutation(
        client,
        toolName,
        operationId,
        legacyFingerprint,
      );
      if (legacy.outcome === "IN_PROGRESS") return inProgressMutationResult();
      if (legacy.outcome === "REPLAY") return resultFromPayload(legacy.result);
    }
    return {
      ...resultFromPayload({
        ok: false,
        error: { code: "CONFLICT", message: "operationId reused with different arguments." },
      } as unknown as Record<string, unknown>),
      isError: true,
    };
  }
  try {
    const result = await mutate();
    if (result.isError) {
      const errorCode = (result.structuredContent as Record<string, unknown> | undefined)?.error as { code?: string } | undefined;
      const code = errorCode?.code;
      const isPermanent = code ? ["INVALID_ARGUMENT", "PERMISSION_DENIED", "CONFLICT", "FAILED_FINAL", "CONFIRMATION_DECLINED", "WRITES_DISABLED"].includes(code) : false;
      await failMcpMutation(client, toolName, operationId, claim.claimToken, isPermanent);
      return result;
    }
    await storeMcpMutationResult(
      client,
      toolName,
      operationId,
      claim.claimToken,
      (result.structuredContent ?? {}) as Record<string, unknown>,
    );
    return result;
  } catch (error) {
    await failMcpMutation(client, toolName, operationId, claim.claimToken, false).catch(() => {});
    throw error;
  }
}

export function createMcpWriteToolHandlers(
  dependencies: McpWriteToolDependencies,
  writesEnabled = false,
  resource = "https://ega.example.com/api/mcp",
) {
  const moduleDeps = {
    createUserClient: dependencies.createUserClient,
  };

  const todayHandlers = createMcpTodayWriteHandlers({
    createUserClient: dependencies.createUserClient,
    clearCompletedMrtr: {
      async firstRound(input, principal) {
        // Fail closed when the signing secret is missing/short: no input_required, no mutation path.
        const secret = getRequestStateSecret();
        const codec = createRequestStateCodec<McpMutationBinding>({ key: secret, ttlSeconds: 300 });
        const argsHash = canonicalMutationFingerprint("ega_clear_completed_today", { date: input.date });
        const requestState = await mintMcpMutationState(codec, {
          user: principal.ownerUserId,
          client: principal.oauthClientId,
          grantId: principal.grantId,
          grantVersion: principal.permissionsVersion,
          resource,
          tool: "ega_clear_completed_today",
          operationId: input.operationId,
          argsHash,
          phase: "awaiting_confirmation",
          targetDate: input.date,
        });
        return inputRequired({
          inputRequests: {
            confirm: inputRequired.elicit({
              message: `Clear completed tasks planned for ${input.date}?`,
              requestedSchema: CONFIRMATION_SCHEMA,
            }),
          },
          requestState,
        }) as unknown;
      },
      async verifySecondRound(ctx, input, principal) {
        const view = requestViewOf(ctx);
        const verifiedState = view?.requestState?.<McpMutationBinding>();
        assertVerifiedMcpMutationState(
          {
            principal: {
              ownerUserId: principal.ownerUserId,
              oauthClientId: principal.oauthClientId,
              grantId: principal.grantId,
              permissionsVersion: principal.permissionsVersion,
            },
            resource,
            tool: "ega_clear_completed_today",
            operationId: input.operationId,
            argsHash: canonicalMutationFingerprint("ega_clear_completed_today", { date: input.date }),
            expectedPhase: "awaiting_confirmation",
            targetDate: input.date,
          },
          verifiedState,
        );
      },
    },
    readVerifiedClearCompletedState: (ctx: unknown) => requestViewOf(ctx)?.requestState?.<McpMutationBinding>(),
    applyPlanMrtr: {
      async firstRound({ input, principal, targetDate, preview }) {
        const secret = getRequestStateSecret();
        const codec = createRequestStateCodec<McpMutationBinding>({ key: secret, ttlSeconds: 300 });
        const argsHash = canonicalMutationFingerprint("ega_apply_today_plan", applyTodayPlanSemanticInput(input));
        const requestState = await mintMcpMutationState(codec, {
          user: principal.ownerUserId,
          client: principal.oauthClientId,
          grantId: principal.grantId,
          grantVersion: principal.permissionsVersion,
          resource,
          tool: "ega_apply_today_plan",
          operationId: input.operationId,
          argsHash,
          phase: "confirm_apply_today_plan",
          targetDate,
          planFingerprint: preview.planFingerprint,
        });
        const moveLines = preview.moves.map((move) => {
          if (move.action === "add") return `add "${move.title}"`;
          if (move.action === "remove") return `remove "${move.title}"`;
          return move.action === "assign_block"
            ? `assign "${move.title}" to block "${move.blockTitle ?? move.toBlockId}"`
            : `unassign "${move.title}" from its work block`;
        });
        const conflictLines = preview.conflicts.map((conflict) => conflict.message);
        const parts = [
          `Apply Today plan changes for ${targetDate}?`,
          `${preview.summary.staysCount} task(s) stay.`,
          moveLines.length ? `Changes: ${moveLines.join("; ")}.` : "No changes.",
          conflictLines.length ? `Conflicts: ${conflictLines.join(" ")}` : "No conflicts.",
          `Plan fingerprint: ${preview.planFingerprint}.`,
        ];
        return inputRequired({
          inputRequests: {
            confirm: inputRequired.elicit({
              message: parts.join(" "),
              requestedSchema: CONFIRMATION_SCHEMA,
            }),
          },
          requestState,
        }) as unknown;
      },
      async verifySecondRound(ctx, input, principal, targetDate) {
        const view = requestViewOf(ctx);
        const verifiedState = view?.requestState?.<McpMutationBinding>();
        assertVerifiedMcpMutationState(
          {
            principal: {
              ownerUserId: principal.ownerUserId,
              oauthClientId: principal.oauthClientId,
              grantId: principal.grantId,
              permissionsVersion: principal.permissionsVersion,
            },
            resource,
            tool: "ega_apply_today_plan",
            operationId: input.operationId,
            argsHash: canonicalMutationFingerprint("ega_apply_today_plan", applyTodayPlanSemanticInput(input)),
            expectedPhase: "confirm_apply_today_plan",
            targetDate,
          },
          verifiedState,
        );
        if (typeof verifiedState?.planFingerprint !== "string" || verifiedState.planFingerprint.trim().length === 0) {
          throw new McpMutationStateError(
            "STATE_MISMATCH",
            'Verified requestState field "planFingerprint" is missing.',
          );
        }
      },
    },
    readVerifiedApplyPlanState: (ctx: unknown) => requestViewOf(ctx)?.requestState?.<McpMutationBinding>(),
  });

  const taskHandlers = createTaskMcpWriteHandlers(moduleDeps);
  const timerHandlers = createMcpTimerModuleHandlers(moduleDeps, writesEnabled);
  const personalOpsHandlers = createMcpPersonalOpsWriteHandlers(moduleDeps);
  const moneyHandlers = createMcpMoneyHandlers(moduleDeps);

  async function withExpenseBalance(authInfo: AuthInfo | undefined, write: Promise<CallToolResult>) {
    const result = await write;
    if (result.isError) return result;
    let currentTotalMinor: number | null = null;
    try {
      requireMcpPermission(authInfo, "personal_ops.read");
      const state = await moneyHandlers.moneyState(authInfo, { mode: "today" });
      const summary = (state.structuredContent as { monthlySummary?: MoneyMonthlySummary } | undefined)?.monthlySummary;
      currentTotalMinor = summary?.currentTotalMinor ?? null;
    } catch (error) {
      if (!(error instanceof McpToolAuthorizationError)) throw error;
    }
    return resultFromPayload({ ...(result.structuredContent as Record<string, unknown>), currentTotalMinor });
  }
  const obligationHandlers = createMcpObligationWriteHandlers(moduleDeps);
  const obligationPaymentHandlers =
    createMcpObligationPaymentWriteHandlers(moduleDeps);

  return {
    async saveWeeklyReview(authInfo: AuthInfo | undefined, input: SaveWeeklyReviewInput & { operationId: string }): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        const principal = requireMcpPermission(authInfo, "tasks.update");
        const client = dependencies.createUserClient(authInfo!.token);
        const { operationId, ...review } = input;
        return await withExclusiveMutation(client, "ega_save_weekly_review", operationId, {
          ...review, weekOf: review.weekOf ?? null, timezone: review.timezone ?? null,
          wins: review.wins ?? null, blockers: review.blockers ?? null, nextSteps: review.nextSteps ?? null,
        }, async () => {
          const result = await writeWeeklyReview(client as unknown as SupabaseClient, principal.ownerUserId, review);
          if (!result.ok) return { ...resultFromPayload({ ok: false, error: { code: result.code === "validation" ? "INVALID_ARGUMENT" : "DEPENDENCY_UNAVAILABLE", message: result.errorMessage } }), isError: true };
          return resultFromPayload({ ok: true, savedReview: result.data });
        });
      } catch (error) { return errorResult(error); }
    },

    async retryCalendarSync(authInfo: AuthInfo | undefined, input: { taskId?: string; operationId: string }): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        const principal = requireMcpPermission(authInfo, "tasks.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_retry_calendar_sync", input.operationId, { taskId: input.taskId ?? null }, async () => {
          const result = await new SupabaseCalendarTaskStatusRepository(client as never).retry({ userId: principal.ownerUserId }, input.taskId);
          if (!result.ok) return { ...resultFromPayload({ ok: false, error: { code: "INTERNAL_ERROR", message: "Unable to queue Calendar retry." } }), isError: true };
          return { ...resultFromPayload(result.value), ...(result.value.ok ? {} : { isError: true }) };
        });
      } catch (error) { return errorResult(error); }
    },

    // Projects
    async createProject(
      authInfo: AuthInfo | undefined,
      input: { name: string; slug?: string; description?: string | null; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "projects.create");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_create_project", input.operationId, { name: input.name, slug: input.slug ?? null, description: input.description ?? null }, () =>
          createProject(authInfo, { name: input.name, slug: input.slug ?? null, description: input.description ?? null, operationId: input.operationId }, moduleDeps),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateProjectStatus(
      authInfo: AuthInfo | undefined,
      input: { projectId: string; status: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "projects.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_update_project_status", input.operationId, { projectId: input.projectId, status: input.status }, () =>
          updateProjectStatus(authInfo, { projectId: input.projectId, status: input.status }, moduleDeps),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async archiveProject(
      authInfo: AuthInfo | undefined,
      input: { projectId: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "projects.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_archive_project", input.operationId, { projectId: input.projectId }, () =>
          archiveProject(authInfo, { projectId: input.projectId }, moduleDeps),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async unarchiveProject(
      authInfo: AuthInfo | undefined,
      input: { projectId: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "projects.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_unarchive_project", input.operationId, { projectId: input.projectId }, () =>
          unarchiveProject(authInfo, { projectId: input.projectId }, moduleDeps),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    // Goals
    async createGoal(
      authInfo: AuthInfo | undefined,
      input: { title: string; projectId: string; description?: string | null; status?: string; slug?: string | null; nextStep?: string | null; health?: string | null; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "goals.create");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_create_goal", input.operationId, { title: input.title, projectId: input.projectId, description: input.description ?? null, status: input.status ?? null, slug: input.slug ?? null, nextStep: input.nextStep ?? null, health: input.health ?? null }, () =>
          createGoal(authInfo, { title: input.title, projectId: input.projectId, description: input.description ?? null, status: input.status, slug: input.slug ?? null, nextStep: input.nextStep ?? null, health: input.health ?? null, operationId: input.operationId }, moduleDeps),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateGoalStatus(
      authInfo: AuthInfo | undefined,
      input: { goalId: string; status: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "goals.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_update_goal_status", input.operationId, { goalId: input.goalId, status: input.status }, () =>
          updateGoalStatus(authInfo, { goalId: input.goalId, status: input.status }, moduleDeps),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateGoalHealth(
      authInfo: AuthInfo | undefined,
      input: { goalId: string; health: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "goals.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_update_goal_health", input.operationId, { goalId: input.goalId, health: input.health }, () =>
          updateGoalHealth(authInfo, { goalId: input.goalId, health: input.health }, moduleDeps),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateGoalNextStep(
      authInfo: AuthInfo | undefined,
      input: { goalId: string; nextStep: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "goals.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_update_goal_next_step", input.operationId, { goalId: input.goalId, nextStep: input.nextStep }, () =>
          updateGoalNextStep(authInfo, { goalId: input.goalId, nextStep: input.nextStep }, moduleDeps),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async archiveGoal(
      authInfo: AuthInfo | undefined,
      input: { goalId: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "goals.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_archive_goal", input.operationId, { goalId: input.goalId }, () =>
          archiveGoal(authInfo, { goalId: input.goalId }, moduleDeps),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async unarchiveGoal(
      authInfo: AuthInfo | undefined,
      input: { goalId: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "goals.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_unarchive_goal", input.operationId, { goalId: input.goalId }, () =>
          unarchiveGoal(authInfo, { goalId: input.goalId }, moduleDeps),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    // Tasks (read via canonical task read model)
    async getTask(
      authInfo: AuthInfo | undefined,
      input: { taskId: string },
    ): Promise<CallToolResult> {
      try {
        return await taskHandlers.getTask(authInfo, { taskId: input.taskId });
      } catch (error) {
        return errorResult(error);
      }
    },

    async createTask(
      authInfo: AuthInfo | undefined,
      input: McpCreateTaskInput,
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "tasks.create");
        const client = dependencies.createUserClient(authInfo!.token);
        const semantic = {
          title: input.title,
          projectId: input.projectId,
          goalId: input.goalId ?? null,
          description: input.description ?? null,
          blockedReason: input.blockedReason ?? null,
          status: input.status ?? null,
          priority: input.priority ?? null,
          dueDate: input.dueDate ?? null,
          estimateMinutes: input.estimateMinutes ?? null,
          ...(input.schedule
            ? { schedule: { ...input.schedule, calendarSyncEnabled: input.schedule.calendarSyncEnabled ?? true } }
            : {}),
        };
        return await withExclusiveMutation(client, "ega_create_task", input.operationId, semantic, () =>
          taskHandlers.createTask(authInfo, {
            title: input.title,
            projectId: input.projectId,
            goalId: input.goalId ?? null,
            description: input.description ?? null,
            blockedReason: input.blockedReason ?? null,
            status: input.status,
            priority: input.priority,
            dueDate: input.dueDate ?? null,
            estimateMinutes: input.estimateMinutes ?? null,
            schedule: semantic.schedule,
            operationId: input.operationId,
          }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateTask(
      authInfo: AuthInfo | undefined,
      input: McpUpdateTaskInput,
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "tasks.update");
        const client = dependencies.createUserClient(authInfo!.token);
        const { operationId, ...semantic } = input;
        return await withExclusiveMutation(client, "ega_update_task", operationId, semantic, () =>
          taskHandlers.updateTask(authInfo, semantic),
          input.schedule === undefined && input.projectId === undefined && input.goalId === undefined ? [{ taskId: input.taskId, title: input.title ?? null, description: input.description ?? null, blockedReason: input.blockedReason ?? null, status: input.status ?? null, priority: input.priority ?? null, dueDate: input.dueDate ?? null, estimateMinutes: input.estimateMinutes ?? null }] : [],
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async archiveTask(
      authInfo: AuthInfo | undefined,
      input: { taskId: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "tasks.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_archive_task", input.operationId, { taskId: input.taskId }, () =>
          taskHandlers.archiveTask(authInfo, { taskId: input.taskId }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async unarchiveTask(
      authInfo: AuthInfo | undefined,
      input: { taskId: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "tasks.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_unarchive_task", input.operationId, { taskId: input.taskId }, () =>
          taskHandlers.unarchiveTask(authInfo, { taskId: input.taskId }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async setTaskFocusRank(
      authInfo: AuthInfo | undefined,
      input: { taskId: string; pinned: boolean; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "tasks.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_set_task_focus_rank", input.operationId, { taskId: input.taskId, pinned: input.pinned }, () =>
          taskHandlers.setTaskFocusRank(authInfo, { taskId: input.taskId, pinned: input.pinned }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async createTaskReminder(
      authInfo: AuthInfo | undefined,
      input: { taskId: string; remindAt: string; deliveryMode?: "push" | "email" | "both"; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "tasks.update");
        const client = dependencies.createUserClient(authInfo!.token);
        const semantic = {
          taskId: input.taskId,
          remindAt: input.remindAt,
          ...(input.deliveryMode !== undefined ? { deliveryMode: input.deliveryMode } : {}),
        };
        return await withExclusiveMutation(client, "ega_create_task_reminder", input.operationId, semantic, () =>
          taskHandlers.createTaskReminder(authInfo, { ...semantic, operationId: input.operationId }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async cancelTaskReminder(
      authInfo: AuthInfo | undefined,
      input: { taskId: string; reminderId: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "tasks.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_cancel_task_reminder", input.operationId, { taskId: input.taskId, reminderId: input.reminderId }, () =>
          taskHandlers.cancelTaskReminder(authInfo, { taskId: input.taskId, reminderId: input.reminderId }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    // Today (projection over tasks)
    async planTaskForToday(
      authInfo: AuthInfo | undefined,
      input: { taskId: string; date: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "today.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_plan_task_for_today", input.operationId, { taskId: input.taskId, date: input.date }, () =>
          todayHandlers.planTaskForToday(authInfo, { taskId: input.taskId, date: input.date }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async setTodayBlockAssignment(
      authInfo: AuthInfo | undefined,
      input: McpTodayBlockAssignmentInput & { operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "today.update");
        const client = dependencies.createUserClient(authInfo!.token);
        const { operationId, ...assignment } = input;
        return await withExclusiveMutation(client, "ega_set_today_block_assignment", operationId, assignment, () =>
          todayHandlers.setTodayBlockAssignment(authInfo, assignment),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async removeTaskFromToday(
      authInfo: AuthInfo | undefined,
      input: { taskId: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "today.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_remove_task_from_today", input.operationId, { taskId: input.taskId }, () =>
          todayHandlers.removeTaskFromToday(authInfo, { taskId: input.taskId }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateTodayTaskStatus(
      authInfo: AuthInfo | undefined,
      input: { taskId: string; status: string; blockedReason?: string | null; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "today.update");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_update_today_task_status", input.operationId, { taskId: input.taskId, status: input.status, blockedReason: input.blockedReason ?? null }, () =>
          todayHandlers.updateTodayTaskStatus(authInfo, { taskId: input.taskId, status: input.status, blockedReason: input.blockedReason ?? null }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    /**
     * MRTR-protected destructive clear. Round 1 (no verified state) returns a
     * real `input_required` without claiming or mutating. Round 2 requires the
     * SDK-verified requestState to match the full authorization binding AND an
     * explicit accepted `confirm` — a declined or cancelled answer NEVER
     * mutates (fail closed).
     */
    async clearCompletedToday(
      authInfo: AuthInfo | undefined,
      input: { date: string; operationId: string },
      ctx?: unknown,
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        const principal = requireMcpPermission(authInfo, "today.update");
        const view = requestViewOf(ctx);
        const verifiedState = view?.requestState?.<McpMutationBinding>();
        if (!verifiedState) {
          // Round 1 — no claim, no mutation.
          return await todayHandlers.clearCompletedToday(authInfo, input, ctx);
        }
        assertVerifiedMcpMutationState(
          {
            principal: {
              ownerUserId: principal.ownerUserId,
              oauthClientId: principal.oauthClientId,
              grantId: principal.grantId,
              permissionsVersion: principal.permissionsVersion,
            },
            resource,
            tool: "ega_clear_completed_today",
            operationId: input.operationId,
            argsHash: canonicalMutationFingerprint("ega_clear_completed_today", { date: input.date }),
            expectedPhase: "awaiting_confirmation",
            targetDate: input.date,
          },
          verifiedState,
        );
        const confirmed = acceptedContent(
          view?.inputResponses as Record<string, unknown>,
          "confirm",
          CONFIRMATION_SCHEMA,
        ) as { confirm?: boolean } | undefined;
        if (!confirmed || confirmed.confirm !== true) {
          // Declined / cancelled / missing → zero mutation, fail closed.
          return {
            ...resultFromPayload({
              ok: false,
              error: { code: "CONFIRMATION_DECLINED", message: "The operator declined this destructive operation; nothing was changed." },
            } as unknown as Record<string, unknown>),
            isError: true,
          };
        }
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_clear_completed_today", input.operationId, { date: input.date }, () =>
          todayHandlers.clearCompletedToday(authInfo, input, ctx),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    /**
     * MRTR-protected Today plan apply. Round 1 previews (zero writes) and
     * elicits confirmation; round 2 requires verified signed state plus an
     * accepted `confirm`, then applies inside the exclusive-mutation receipt.
     */
    async applyTodayPlan(
      authInfo: AuthInfo | undefined,
      input: McpApplyTodayPlanInput,
      ctx?: unknown,
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        const principal = requireMcpPermission(authInfo, "today.update");
        const view = requestViewOf(ctx);
        const verifiedState = view?.requestState?.<McpMutationBinding>();
        if (!verifiedState) {
          return await todayHandlers.applyTodayPlan(authInfo, input, ctx);
        }
        const client = dependencies.createUserClient(authInfo!.token);
        const resolved = await resolveTimeContext(
          { userId: principal.ownerUserId } as never,
          new SupabaseTimeContextRepository(client as never),
          { requestedTimezone: input.timezone },
        );
        if (!resolved.ok) return errorResult(new Error("Failed to resolve the owner timezone."));
        const targetDate = input.date ?? resolved.data.localDate;
        assertVerifiedMcpMutationState(
          {
            principal: {
              ownerUserId: principal.ownerUserId,
              oauthClientId: principal.oauthClientId,
              grantId: principal.grantId,
              permissionsVersion: principal.permissionsVersion,
            },
            resource,
            tool: "ega_apply_today_plan",
            operationId: input.operationId,
            argsHash: canonicalMutationFingerprint("ega_apply_today_plan", applyTodayPlanSemanticInput(input)),
            expectedPhase: "confirm_apply_today_plan",
            targetDate,
          },
          verifiedState,
        );
        const confirmed = acceptedContent(
          view?.inputResponses as Record<string, unknown>,
          "confirm",
          CONFIRMATION_SCHEMA,
        ) as { confirm?: boolean } | undefined;
        if (!confirmed || confirmed.confirm !== true) {
          return {
            ...resultFromPayload({
              ok: false,
              error: { code: "CONFIRMATION_DECLINED", message: "The operator declined this destructive operation; nothing was changed." },
            } as unknown as Record<string, unknown>),
            isError: true,
          };
        }
        return await withExclusiveMutation(
          client,
          "ega_apply_today_plan",
          input.operationId,
          applyTodayPlanSemanticInput(input),
          () => todayHandlers.applyTodayPlan(authInfo, input, ctx),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateTodayWorkBlockStatus(
      authInfo: AuthInfo | undefined,
      input: { date?: string; timezone?: string; blockId: string; status: "active" | "completed" | "skipped"; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "today.update");
        const client = dependencies.createUserClient(authInfo!.token);
        const { operationId, ...semantic } = input;
        return await withExclusiveMutation(client, "ega_update_today_work_block_status", operationId, semantic, () =>
          todayHandlers.updateTodayWorkBlockStatus(authInfo, semantic),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async addTodayMeeting(
      authInfo: AuthInfo | undefined,
      input: { date?: string; timezone?: string; title: string; startLocalTime: string; endLocalTime: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "today.update");
        const client = dependencies.createUserClient(authInfo!.token);
        const { operationId, ...semantic } = input;
        return await withExclusiveMutation(client, "ega_add_today_meeting", operationId, semantic, () =>
          todayHandlers.addTodayMeeting(authInfo, semantic),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    // Timer
    async startTimer(
      authInfo: AuthInfo | undefined,
      input: McpTimerStartInput & { operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "timer.create");
        if (input.switchFromSessionId) requireMcpPermission(authInfo, "timer.update");
        const client = dependencies.createUserClient(authInfo!.token);
        const semantic = {
          taskId: input.taskId,
          ...(input.workBlockId ? { workBlockId: input.workBlockId } : {}),
          ...(input.switchFromSessionId ? { switchFromSessionId: input.switchFromSessionId } : {}),
          ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
        };
        return await withExclusiveMutation(client, "ega_start_timer", input.operationId, semantic, () =>
          timerHandlers.startTimer(authInfo, { ...semantic, operationId: input.operationId }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async logTimerSession(authInfo: AuthInfo | undefined, input: McpTimerLogInput): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "timer.create");
        const client = dependencies.createUserClient(authInfo!.token);
        const { operationId, ...semantic } = input;
        return await withExclusiveMutation(client, "ega_log_timer_session", operationId, semantic, () =>
          timerHandlers.logTimerSession(authInfo, input),
        );
      } catch (error) { return errorResult(error); }
    },

    async updateTimerSession(authInfo: AuthInfo | undefined, input: McpTimerUpdateInput): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "timer.update");
        const client = dependencies.createUserClient(authInfo!.token);
        const { operationId, ...semantic } = input;
        return await withExclusiveMutation(client, "ega_update_timer_session", operationId, semantic, () =>
          timerHandlers.updateTimerSession(authInfo, input),
        );
      } catch (error) { return errorResult(error); }
    },

    async stopTimer(
      authInfo: AuthInfo | undefined,
      input: { sessionId: string; operationId: string; handoffNote?: string | null; endedAt?: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "timer.update");
        const client = dependencies.createUserClient(authInfo!.token);
        const semantic = {
          sessionId: input.sessionId,
          ...(input.handoffNote !== undefined ? { handoffNote: input.handoffNote } : {}),
          ...(input.endedAt !== undefined ? { endedAt: input.endedAt } : {}),
        };
        return await withExclusiveMutation(client, "ega_stop_timer", input.operationId, semantic, () =>
          timerHandlers.stopTimer(authInfo, semantic),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    // Personal Operations (PO-13): explicit personal_ops.write grant only.
    async createPersonalOpsExpense(
      authInfo: AuthInfo | undefined,
      input: {
        occurredAt: string;
        amountMinor: number;
        category: string;
        needVsWant: "need" | "want";
        itemLabel?: string | null;
        note?: string | null;
        merchant?: string | null;
        paymentMethod?: string | null;
        idempotencyKey: string;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        // The outer receipt binds every semantic create field, matching the
        // canonical create fingerprint. A changed note/merchant/method/intent
        // must conflict instead of replaying an earlier purchase.
        return await withExclusiveMutation(client, "ega_create_personal_ops_expense", input.operationId, {
          occurredAt: canonicalReceiptInstant(input.occurredAt),
          amountMinor: input.amountMinor,
          category: input.category,
          needVsWant: input.needVsWant,
          ...(canonicalReceiptText(input.itemLabel) ? { itemLabel: canonicalReceiptText(input.itemLabel) } : {}),
          note: canonicalReceiptText(input.note),
          merchant: canonicalReceiptText(input.merchant),
          paymentMethod: input.paymentMethod ?? null,
          idempotencyKey: input.idempotencyKey,
        }, () =>
          withExpenseBalance(authInfo, personalOpsHandlers.createPersonalOpsExpense(authInfo, input, input.operationId)),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    // MONEY-02 contract write names. They share the same canonical use cases
    // and full-input outer receipts as the compatibility create tool.
    async createMoneyExpenses(
      authInfo: AuthInfo | undefined,
      input: MoneyExpenseBatchInput,
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        const purchases = [];
        let bookingDate: string | undefined;
        for (const [index, purchase] of input.purchases.entries()) {
          const parsed = parseCreateExpenseInput({
            ...purchase,
            occurredAt: input.occurredAt,
            idempotencyKey: `mcp-batch:${input.operationId}:${index + 1}`,
          });
          if (!parsed.ok) {
            return {
              ...resultFromPayload({ ok: false, error: { code: "INVALID_ARGUMENT", message: parsed.message } }),
              isError: true,
            };
          }
          const values = parsed.value;
          bookingDate = values.bookingDate;
          purchases.push({
            ...values,
            countsInDaily: defaultCountsInDaily("expense", null, values.category),
            createFingerprint: createHash("sha256").update(canonicalExpenseCreatePayload(values)).digest("hex"),
          });
        }
        const { data, error } = await (client as unknown as SupabaseClient).rpc("money_record_expense_batch", {
          p_operation_id: input.operationId,
          p_args_hash: canonicalMutationFingerprint("ega_money_create_expenses", { bookingDate, purchases }),
          p_booking_date: bookingDate,
          p_purchases: purchases,
        });
        if (error || !data) {
          const code = error?.code === "23505" ? "CONFLICT"
            : error?.code === "42501" ? "PERMISSION_DENIED"
            : error?.code?.startsWith("22") || error?.code === "23514" ? "INVALID_ARGUMENT"
            : "DEPENDENCY_UNAVAILABLE";
          return {
            ...resultFromPayload({
              ok: false, operationId: input.operationId,
              error: { code, message: "The purchase batch could not be confirmed. Look up this operation ID before retrying." },
            }),
            isError: true,
          };
        }
        const result = resultFromPayload(data);
        return data.ok === true ? result : { ...result, isError: true };
      } catch (error) {
        return errorResult(error);
      }
    },

    async createMoneyExpense(
      authInfo: AuthInfo | undefined,
      input: {
        occurredAt: string;
        amountMinor: number;
        category: string;
        needVsWant: "need" | "want";
        itemLabel?: string | null;
        note?: string | null;
        merchant?: string | null;
        paymentMethod?: string | null;
        idempotencyKey: string;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_create_expense", input.operationId, {
          occurredAt: canonicalReceiptInstant(input.occurredAt),
          amountMinor: input.amountMinor,
          category: input.category,
          needVsWant: input.needVsWant,
          ...(canonicalReceiptText(input.itemLabel) ? { itemLabel: canonicalReceiptText(input.itemLabel) } : {}),
          note: canonicalReceiptText(input.note),
          merchant: canonicalReceiptText(input.merchant),
          paymentMethod: input.paymentMethod ?? null,
          idempotencyKey: input.idempotencyKey,
        }, () =>
          withExpenseBalance(authInfo, moneyHandlers.createMoneyExpense(authInfo, {
            occurredAt: input.occurredAt,
            amountMinor: input.amountMinor,
            category: input.category as never,
            needVsWant: input.needVsWant,
            itemLabel: input.itemLabel,
            note: input.note ?? null,
            merchant: input.merchant ?? null,
            paymentMethod: (input.paymentMethod as never) ?? null,
            idempotencyKey: input.idempotencyKey,
            operationId: input.operationId,
          })),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateMoneyExpense(
      authInfo: AuthInfo | undefined,
      input: {
        expenseId: string;
        expectedVersion: number;
        occurredAt?: string;
        amountMinor?: number;
        category?: string;
        needVsWant?: "need" | "want";
        itemLabel?: string | null;
        note?: string | null;
        merchant?: string | null;
        paymentMethod?: string | null;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        // Bind only provided fields so "clear the note" (null) and "leave the
        // note alone" (omitted) remain distinct semantic inputs.
        const semantic: Record<string, unknown> = {
          expenseId: input.expenseId,
          expectedVersion: input.expectedVersion,
        };
        if (input.occurredAt !== undefined) {
          semantic.occurredAt = canonicalReceiptInstant(input.occurredAt);
        }
        if (input.amountMinor !== undefined) semantic.amountMinor = input.amountMinor;
        if (input.category !== undefined) semantic.category = input.category;
        if (input.needVsWant !== undefined) semantic.needVsWant = input.needVsWant;
        if (input.itemLabel !== undefined) semantic.itemLabel = canonicalReceiptText(input.itemLabel);
        if (input.note !== undefined) semantic.note = canonicalReceiptText(input.note);
        if (input.merchant !== undefined) semantic.merchant = canonicalReceiptText(input.merchant);
        if (input.paymentMethod !== undefined) {
          semantic.paymentMethod = input.paymentMethod ?? null;
        }
        return await withExclusiveMutation(client, "ega_money_update_expense", input.operationId, semantic, () =>
          withExpenseBalance(authInfo, moneyHandlers.updateMoneyExpense(authInfo, {
            expenseId: input.expenseId,
            expectedVersion: input.expectedVersion,
            occurredAt: input.occurredAt,
            amountMinor: input.amountMinor,
            category: input.category as never,
            needVsWant: input.needVsWant,
            itemLabel: input.itemLabel,
            note: input.note,
            merchant: input.merchant,
            paymentMethod: (input.paymentMethod as never),
            operationId: input.operationId,
          })),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async deleteMoneyExpense(
      authInfo: AuthInfo | undefined,
      input: { expenseId: string; expectedVersion: number; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(
          client,
          "ega_money_delete_expense",
          input.operationId,
          {
            expenseId: input.expenseId,
            expectedVersion: input.expectedVersion,
          },
          () => withExpenseBalance(authInfo, moneyHandlers.deleteMoneyExpense(authInfo, input)),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async savePersonalOpsCheckin(
      authInfo: AuthInfo | undefined,
      input: { localDate: string; timezone: string; patch: Record<string, unknown>; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_save_personal_ops_checkin", input.operationId, {
          localDate: input.localDate,
          patch: input.patch,
        }, () =>
          personalOpsHandlers.savePersonalOpsCheckin(authInfo, input, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    // Money period/settings writes (MONEY-03): the full normalized input is in
    // the outer receipt, so a changed active date, opening, source, evidence,
    // settings or target period conflicts instead of replaying.
    async updateMoneySettings(
      authInfo: AuthInfo | undefined,
      input: {
        operationId: string;
        periodId?: string;
        version?: number;
        startDate?: string;
        endDate?: string;
        timezone?: string;
        activeDate?: string;
        opening?: {
          amountMinor: number;
          source: "user_entered" | "carry_forward" | "verified_source";
          cutoffDate?: string | null;
          evidence?: string | null;
          note?: string | null;
        } | null;
        settings?: Record<string, unknown>;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        const semantic = {
          periodId: input.periodId ?? null,
          version: input.version ?? null,
          startDate: input.startDate ?? null,
          endDate: input.endDate ?? null,
          timezone: input.timezone ?? null,
          activeDate: input.activeDate ?? null,
          opening: input.opening
            ? {
                amountMinor: input.opening.amountMinor,
                source: input.opening.source,
                cutoffDate: input.opening.cutoffDate ?? null,
                evidence: input.opening.evidence ?? null,
                note: input.opening.note ?? null,
              }
            : null,
          settings: input.settings ?? null,
        };
        return await withExclusiveMutation(
          client,
          "ega_money_update_settings",
          input.operationId,
          semantic,
          () =>
            moneyHandlers.updateMoneySettings(
              authInfo,
              input,
              input.operationId,
            ),
        );
      } catch (error) {
        return errorResult(error);
      }
    },
    async rebaseMoneyDayStartBaseline(authInfo: AuthInfo | undefined, input: { periodId: string; operationId: string }): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_rebase_day_start_baseline", input.operationId, { periodId: input.periodId }, () =>
          moneyHandlers.rebaseMoneyDayStartBaseline(authInfo, input.periodId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },
    // MONEY-10 explicit rollover. The full semantic request is in the outer
    // receipt: a changed date, opening, unpaid treatment or acceptance note
    // conflicts instead of replaying a different successor.
    async rolloverMoneyPeriod(
      authInfo: AuthInfo | undefined,
      input: {
        operationId: string;
        periodId: string;
        expectedVersion: number;
        startDate: string;
        endDate: string;
        opening:
          | { mode: "carry_forward" }
          | {
              mode: "verified_source";
              amountMinor: number;
              cutoffDate: string;
              evidence: string;
              note?: string | null;
            };
        unpaidItems?:
          | {
              treatment: "keep_pending" | "carry_forward" | "cancel";
              reason?: string | null;
            }
          | null;
        settingsOverrides?: Record<string, unknown> | null;
        allowUncoveredDays?: boolean;
        acceptClosingDifferenceNote?: string | null;
        acceptUnverifiedDaysNote?: string | null;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        const semantic = {
          periodId: input.periodId,
          expectedVersion: input.expectedVersion,
          startDate: input.startDate,
          endDate: input.endDate,
          opening: input.opening,
          unpaidItems: input.unpaidItems ?? null,
          settingsOverrides: input.settingsOverrides ?? null,
          allowUncoveredDays: input.allowUncoveredDays ?? false,
          acceptClosingDifferenceNote:
            input.acceptClosingDifferenceNote ?? null,
          ...(input.acceptUnverifiedDaysNote == null
            ? {}
            : { acceptUnverifiedDaysNote: input.acceptUnverifiedDaysNote }),
        };
        return await withExclusiveMutation(
          client,
          "ega_money_rollover_period",
          input.operationId,
          semantic,
          () => moneyHandlers.rolloverMoneyPeriod(authInfo, input),
        );
      } catch (error) {
        return errorResult(error);
      }
    },
    // MONEY-09: durable day close. The receipt binds the full semantic close
    // input, including every final purchase and its stable identity, so a
    // changed request cannot replay an earlier close.
    async closeMoneyDay(
      authInfo: AuthInfo | undefined,
      input: {
        version: number;
        periodId?: string;
        date?: string;
        note?: string | null;
        operationId: string;
        finalPurchases?: ReadonlyArray<{
          amountMinor: number;
          category: string;
          note?: string | null;
          merchant?: string | null;
          needVsWant: "need" | "want";
          paymentMethod?: string | null;
          purpose?: "fixed" | "flexible" | "emergency" | null;
          countsInDaily?: boolean;
          idempotencyKey: string;
        }>;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        const receiptPurchases = (input.finalPurchases ?? []).map(
          (purchase) => ({
            amountMinor: purchase.amountMinor,
            category: purchase.category,
            note: canonicalReceiptText(purchase.note),
            merchant: canonicalReceiptText(purchase.merchant),
            needVsWant: purchase.needVsWant,
            paymentMethod: purchase.paymentMethod ?? null,
            purpose: purchase.purpose ?? null,
            countsInDaily: purchase.countsInDaily,
            idempotencyKey: purchase.idempotencyKey,
          }),
        );
        // New receipts bind the effective daily classification, matching the
        // application close fingerprint. The pre-change receipt normalized an
        // omitted flag to null; that shape is only a compatibility lookup for
        // an existing receipt and never creates a new one.
        const semanticPurchases = receiptPurchases
          .map(({ countsInDaily, ...purchase }) => ({
            ...purchase,
            countsInDaily:
              countsInDaily ??
              defaultCountsInDaily(
                "expense",
                purchase.purpose,
                purchase.category as ExpenseCategory,
              ),
          }))
          .sort((left, right) =>
            left.idempotencyKey.localeCompare(right.idempotencyKey),
          );
        const legacyPurchases = receiptPurchases
          .map(({ countsInDaily, ...purchase }) => ({
            ...purchase,
            countsInDaily: countsInDaily ?? true,
          }))
          .sort((left, right) =>
            left.idempotencyKey.localeCompare(right.idempotencyKey),
          );
        return await withExclusiveMutation(
          client,
          "ega_money_close_day",
          input.operationId,
          {
            periodId: input.periodId ?? null,
            version: input.version,
            date: input.date ?? null,
            note: canonicalReceiptText(input.note),
            finalPurchases: semanticPurchases,
          },
          () => moneyHandlers.closeMoneyDay(authInfo, input as never),
          [
            {
              periodId: input.periodId ?? null,
              version: input.version,
              date: input.date ?? null,
              note: canonicalReceiptText(input.note),
              finalPurchases: legacyPurchases,
            },
          ],
        );
      } catch (error) {
        return errorResult(error);
      }
    },
    // MONEY-04: one canonical ledger for income/savings/adjustment movements.
    async createMoneyMovement(
      authInfo: AuthInfo | undefined,
      input: {
        kind: string;
        direction?: "in" | "out";
        amountMinor: number;
        category?: string | null;
        note?: string | null;
        merchant?: string | null;
        needVsWant?: "need" | "want" | null;
        paymentMethod?: string | null;
        purpose?: "fixed" | "flexible" | "emergency" | null;
        countsInDaily?: boolean;
        bookingDate?: string;
        occurredAt?: string | null;
        idempotencyKey: string;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        // The outer receipt binds every semantic field, including the daily
        // inclusion flag and the date-only occurrence state, so a changed
        // request cannot replay an earlier movement.
        return await withExclusiveMutation(client, "ega_money_create_movement", input.operationId, {
          kind: input.kind,
          direction: input.direction ?? null,
          amountMinor: input.amountMinor,
          category: input.category ?? null,
          note: canonicalReceiptText(input.note),
          merchant: canonicalReceiptText(input.merchant),
          needVsWant: input.needVsWant ?? null,
          paymentMethod: input.paymentMethod ?? null,
          purpose: input.purpose ?? null,
          countsInDaily: input.countsInDaily ?? null,
          bookingDate: input.bookingDate ?? null,
          occurredAt:
            input.occurredAt == null ? null : canonicalReceiptInstant(input.occurredAt),
          idempotencyKey: input.idempotencyKey,
        }, () =>
          moneyHandlers.createMoneyMovement(
            authInfo,
            {
              ...input,
              kind: input.kind as never,
              category: input.category ?? null,
              needVsWant: input.needVsWant ?? null,
              purpose: input.purpose ?? null,
              ...(input.countsInDaily !== undefined
                ? { countsInDaily: input.countsInDaily }
                : {}),
              ...(input.bookingDate !== undefined ? { bookingDate: input.bookingDate } : {}),
              occurredAt: input.occurredAt ?? null,
            },
            input.operationId,
          ),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateMoneyMovement(
      authInfo: AuthInfo | undefined,
      input: {
        movementId: string;
        version: number;
        bookingDate?: string;
        occurredAt?: string | null;
        amountMinor?: number;
        category?: string;
        note?: string | null;
        merchant?: string | null;
        needVsWant?: "need" | "want";
        paymentMethod?: string | null;
        purpose?: "fixed" | "flexible" | "emergency" | null;
        countsInDaily?: boolean;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        // Bind presence, not just value: omitting a field means "unchanged",
        // while an explicit null clears it. The two must not share a receipt.
        const semanticInput: Record<string, unknown> = {
          movementId: input.movementId,
          expectedVersion: input.version,
        };
        if (input.bookingDate !== undefined) semanticInput.bookingDate = input.bookingDate;
        if (input.occurredAt !== undefined) {
          semanticInput.occurredAt =
            input.occurredAt === null ? null : canonicalReceiptInstant(input.occurredAt);
        }
        if (input.amountMinor !== undefined) semanticInput.amountMinor = input.amountMinor;
        if (input.category !== undefined) semanticInput.category = input.category;
        if (input.note !== undefined) semanticInput.note = canonicalReceiptText(input.note);
        if (input.merchant !== undefined) semanticInput.merchant = canonicalReceiptText(input.merchant);
        if (input.needVsWant !== undefined) semanticInput.needVsWant = input.needVsWant;
        if (input.paymentMethod !== undefined) semanticInput.paymentMethod = input.paymentMethod;
        if (input.purpose !== undefined) semanticInput.purpose = input.purpose;
        if (input.countsInDaily !== undefined) semanticInput.countsInDaily = input.countsInDaily;
        return await withExclusiveMutation(client, "ega_money_update_movement", input.operationId, semanticInput, () =>
          moneyHandlers.updateMoneyMovement(
            authInfo,
            {
              ...input,
              category: input.category,
              note: input.note,
              merchant: input.merchant,
              needVsWant: input.needVsWant,
              paymentMethod: input.paymentMethod,
              purpose: input.purpose,
            },
            input.operationId,
          ),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    // MONEY-05 writes: the full normalized input is stored in the outer
    // receipt, and each mutation calls the canonical application use case.
    async setMoneyAllocation(
      authInfo: AuthInfo | undefined,
      input: {
        periodStartDate: string;
        periodEndDate: string;
        version: number;
        allocations?: Record<string, number | null>;
        savingsTargetMinor?: number | null;
        emergencyTargetMinor?: number | null;
        coffeeWeeklySpendLimitMinor?: number | null;
        coffeeWeeklyVisitLimit?: number | null;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        const semanticInput: Record<string, unknown> = {
          periodStartDate: input.periodStartDate,
          periodEndDate: input.periodEndDate,
          expectedVersion: input.version,
        };
        if (input.allocations !== undefined) {
          semanticInput.allocations = Object.fromEntries(
            Object.entries(input.allocations).sort(([a], [b]) => a.localeCompare(b)),
          );
        }
        if (input.savingsTargetMinor !== undefined) {
          semanticInput.savingsTargetMinor = input.savingsTargetMinor;
        }
        if (input.emergencyTargetMinor !== undefined) {
          semanticInput.emergencyTargetMinor = input.emergencyTargetMinor;
        }
        if (input.coffeeWeeklySpendLimitMinor !== undefined) {
          semanticInput.coffeeWeeklySpendLimitMinor = input.coffeeWeeklySpendLimitMinor;
        }
        if (input.coffeeWeeklyVisitLimit !== undefined) {
          semanticInput.coffeeWeeklyVisitLimit = input.coffeeWeeklyVisitLimit;
        }
        return await withExclusiveMutation(client, "ega_money_set_allocation", input.operationId, semanticInput, () =>
          moneyHandlers.setMoneyAllocation(authInfo, input, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async classifyMoneyExpense(
      authInfo: AuthInfo | undefined,
      input: {
        expenseId: string;
        version: number;
        category: string;
        note?: string | null;
        needVsWant?: "need" | "want";
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        const semanticInput: Record<string, unknown> = {
          expenseId: input.expenseId,
          expectedVersion: input.version,
          category: input.category,
        };
        if (input.note !== undefined) semanticInput.note = canonicalReceiptText(input.note);
        if (input.needVsWant !== undefined) semanticInput.needVsWant = input.needVsWant;
        return await withExclusiveMutation(client, "ega_money_classify_expense", input.operationId, semanticInput, () =>
          moneyHandlers.classifyMoneyExpense(authInfo, input, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async recordCoffeeVisit(
      authInfo: AuthInfo | undefined,
      input: {
        visitKey: string;
        localDate: string;
        timezone: string;
        expenseIds: string[];
        note?: string | null;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_record_coffee_visit", input.operationId, {
          // Match the domain visit parser's identity: trimmed text, lowercase
          // canonical UUIDs, duplicate lines collapsed, sorted for stable hashing.
          visitKey: input.visitKey.trim(),
          localDate: input.localDate.trim(),
          timezone: input.timezone.trim(),
          expenseIds: [
            ...new Set(input.expenseIds.map((id) => id.trim().toLowerCase())),
          ].sort(),
          note: canonicalReceiptText(input.note ?? null),
        }, () => moneyHandlers.recordCoffeeVisit(authInfo, input, input.operationId));
      } catch (error) {
        return errorResult(error);
      }
    },

    async deleteCoffeeVisit(
      authInfo: AuthInfo | undefined,
      input: { visitId: string; version: number; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_delete_coffee_visit", input.operationId, {
          visitId: input.visitId,
          expectedVersion: input.version,
        }, () => moneyHandlers.deleteCoffeeVisit(authInfo, input, input.operationId));
      } catch (error) {
        return errorResult(error);
      }
    },

    // Money obligations (MONEY-06): explicit personal_ops.write grant only.
    // Receipts bind the full normalized semantic input, and no tool here can
    // mark an obligation paid — only the MONEY-07 atomic payment path can.
    async createMoneyObligation(
      authInfo: AuthInfo | undefined,
      input: {
        kind: string;
        description: string;
        amountMinor: number;
        dueDate?: string | null;
        periodStart?: string;
        periodEnd?: string;
        templateId?: string | null;
        needVsWant?: "need" | "want" | null;
        purpose?: string | null;
        countsInDaily?: boolean | null;
        category?: string | null;
        stateEffectiveDate?: string;
        idempotencyKey: string;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_create_obligation", input.operationId, {
          kind: input.kind,
          description: canonicalReceiptText(input.description),
          amountMinor: input.amountMinor,
          dueDate: input.dueDate ?? null,
          periodStart: input.periodStart ?? null,
          periodEnd: input.periodEnd ?? null,
          templateId: input.templateId ?? null,
          needVsWant: input.needVsWant ?? null,
          purpose: input.purpose ?? null,
          countsInDaily: input.countsInDaily ?? null,
          category: input.category ?? null,
          stateEffectiveDate: input.stateEffectiveDate ?? null,
          idempotencyKey: input.idempotencyKey,
        }, () =>
          obligationHandlers.createObligation(authInfo, input as never, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateMoneyObligation(
      authInfo: AuthInfo | undefined,
      input: {
        obligationId: string;
        version: number;
        description?: string;
        amountMinor?: number;
        periodStart?: string;
        periodEnd?: string;
        dueDate?: string | null;
        needVsWant?: "need" | "want" | null;
        purpose?: string;
        countsInDaily?: boolean;
        category?: string | null;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_update_obligation", input.operationId, {
          obligationId: input.obligationId,
          version: input.version,
          ...(input.description !== undefined
            ? { description: canonicalReceiptText(input.description) }
            : {}),
          ...(input.amountMinor !== undefined ? { amountMinor: input.amountMinor } : {}),
          ...(input.periodStart !== undefined ? { periodStart: input.periodStart } : {}),
          ...(input.periodEnd !== undefined ? { periodEnd: input.periodEnd } : {}),
          ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
          ...(input.needVsWant !== undefined ? { needVsWant: input.needVsWant } : {}),
          ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
          ...(input.countsInDaily !== undefined
            ? { countsInDaily: input.countsInDaily }
            : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
        }, () =>
          obligationHandlers.updateObligation(authInfo, input as never, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async transitionMoneyObligation(
      authInfo: AuthInfo | undefined,
      input: {
        obligationId: string;
        version: number;
        to: string;
        effectiveDate: string;
        reason?: string | null;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_transition_obligation", input.operationId, {
          obligationId: input.obligationId,
          version: input.version,
          to: input.to,
          effectiveDate: input.effectiveDate,
          reason: input.reason === undefined ? null : canonicalReceiptText(input.reason),
        }, () =>
          obligationHandlers.transitionObligation(authInfo, input as never, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async createMoneyObligationTemplate(
      authInfo: AuthInfo | undefined,
      input: {
        kind: string;
        description: string;
        amountMinor: number;
        cadence: string;
        dueDayOfMonth?: number | null;
        dueWeekday?: number | null;
        startDate: string;
        endDate?: string | null;
        needVsWant?: "need" | "want" | null;
        purpose?: string | null;
        countsInDaily?: boolean | null;
        category?: string | null;
        idempotencyKey: string;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_create_obligation_template", input.operationId, {
          kind: input.kind,
          description: canonicalReceiptText(input.description),
          amountMinor: input.amountMinor,
          cadence: input.cadence,
          dueDayOfMonth: input.dueDayOfMonth ?? null,
          dueWeekday: input.dueWeekday ?? null,
          startDate: input.startDate,
          endDate: input.endDate ?? null,
          needVsWant: input.needVsWant ?? null,
          purpose: input.purpose ?? null,
          countsInDaily: input.countsInDaily ?? null,
          category: input.category ?? null,
          idempotencyKey: input.idempotencyKey,
        }, () =>
          obligationHandlers.createObligationTemplate(authInfo, input as never, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateMoneyObligationTemplate(
      authInfo: AuthInfo | undefined,
      input: {
        templateId: string;
        version: number;
        description?: string;
        amountMinor?: number;
        cadence?: string;
        dueDayOfMonth?: number | null;
        dueWeekday?: number | null;
        startDate?: string;
        endDate?: string | null;
        needVsWant?: "need" | "want" | null;
        purpose?: string | null;
        countsInDaily?: boolean | null;
        category?: string | null;
        lifecycle?: "active" | "archived";
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_update_obligation_template", input.operationId, {
          templateId: input.templateId,
          version: input.version,
          ...(input.description !== undefined
            ? { description: canonicalReceiptText(input.description) }
            : {}),
          ...(input.amountMinor !== undefined ? { amountMinor: input.amountMinor } : {}),
          ...(input.cadence !== undefined ? { cadence: input.cadence } : {}),
          ...(input.dueDayOfMonth !== undefined
            ? { dueDayOfMonth: input.dueDayOfMonth }
            : {}),
          ...(input.dueWeekday !== undefined ? { dueWeekday: input.dueWeekday } : {}),
          ...(input.startDate !== undefined ? { startDate: input.startDate } : {}),
          ...(input.endDate !== undefined ? { endDate: input.endDate } : {}),
          ...(input.needVsWant !== undefined ? { needVsWant: input.needVsWant } : {}),
          ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
          ...(input.countsInDaily !== undefined
            ? { countsInDaily: input.countsInDaily }
            : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.lifecycle !== undefined ? { lifecycle: input.lifecycle } : {}),
        }, () =>
          obligationHandlers.updateObligationTemplate(authInfo, input as never, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async generateMoneyObligations(
      authInfo: AuthInfo | undefined,
      input: { templateId: string; throughDate: string; operationId: string },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_generate_obligations", input.operationId, {
          templateId: input.templateId,
          throughDate: input.throughDate,
        }, () =>
          obligationHandlers.generateObligations(authInfo, input, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    // Money obligation payments (MONEY-07): one atomic payment, correction or
    // undo. The receipt binds the full semantic input, and the operation id is
    // the retry identity of the write.
    async payMoneyObligation(
      authInfo: AuthInfo | undefined,
      input: {
        obligationId: string;
        version: number;
        bookingDate: string;
        needVsWant?: "need" | "want" | null;
        countsInDaily?: boolean | null;
        paymentMethod?: string | null;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_pay_obligation", input.operationId, {
          obligationId: input.obligationId,
          version: input.version,
          bookingDate: input.bookingDate,
          needVsWant: input.needVsWant ?? null,
          countsInDaily: input.countsInDaily ?? null,
          paymentMethod: input.paymentMethod ?? null,
        }, () =>
          obligationPaymentHandlers.payObligation(authInfo, input as never, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async correctMoneyObligationPayment(
      authInfo: AuthInfo | undefined,
      input: {
        obligationId: string;
        version: number;
        amountMinor: number;
        bookingDate: string;
        countsInDaily?: boolean | null;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_correct_obligation_payment", input.operationId, {
          obligationId: input.obligationId,
          version: input.version,
          amountMinor: input.amountMinor,
          bookingDate: input.bookingDate,
          countsInDaily: input.countsInDaily ?? null,
        }, () =>
          obligationPaymentHandlers.correctObligationPayment(authInfo, input as never, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    async undoMoneyObligationPayment(
      authInfo: AuthInfo | undefined,
      input: {
        obligationId: string;
        version: number;
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        requireMcpPermission(authInfo, "personal_ops.write");
        const client = dependencies.createUserClient(authInfo!.token);
        return await withExclusiveMutation(client, "ega_money_undo_obligation_payment", input.operationId, {
          obligationId: input.obligationId,
          version: input.version,
        }, () =>
          obligationPaymentHandlers.undoObligationPayment(authInfo, input as never, input.operationId),
        );
      } catch (error) {
        return errorResult(error);
      }
    },

    // Quick Notes capture: saved inbox items only. The MCP operation receipt
    // (withExclusiveMutation) plus the canonical inbox idempotency key make a
    // retry with the same operationId replay the original saved note.
    async captureQuickNote(
      authInfo: AuthInfo | undefined,
      input: {
        title: string;
        body?: string | null;
        type?: string;
        projectId?: string | null;
        priority?: string;
        tags?: string[];
        operationId: string;
      },
    ): Promise<CallToolResult> {
      try {
        assertWritesEnabled(writesEnabled);
        const principal = requireMcpPermission(authInfo, "tasks.create");
        const client = dependencies.createUserClient(authInfo!.token);
        const semantic = {
          title: input.title.trim(),
          body: input.body ?? null,
          type: input.type ?? null,
          projectId: input.projectId ?? null,
          priority: input.priority ?? null,
          tags: input.tags ?? null,
        };
        const boundedKey = `mcp:${principal.oauthClientId}:${input.operationId}`;
        const idempotencyKey = boundedKey.length <= 128 ? boundedKey : `mcp:${input.operationId}`;
        return await withExclusiveMutation(
          client,
          "ega_capture_quick_note",
          input.operationId,
          semantic,
          async () => {
            const result = await createInboxItem(
              createAuthenticatedActor(principal.ownerUserId),
              new SupabaseInboxRepository(client as never),
              {
                title: input.title,
                body: input.body,
                type: input.type,
                projectId: input.projectId,
                priority: input.priority,
                tags: input.tags,
                idempotencyKey,
              },
            );
            if (!result.ok) {
              const code = result.code === "validation"
                ? "INVALID_ARGUMENT"
                : result.code === "conflict"
                  ? "CONFLICT"
                  : "DEPENDENCY_UNAVAILABLE";
              return {
                ...resultFromPayload({
                  ok: false,
                  error: {
                    code,
                    message: code === "DEPENDENCY_UNAVAILABLE"
                      ? "EGA House data is temporarily unavailable."
                      : result.errorMessage,
                  },
                }),
                isError: true,
              };
            }
            return resultFromPayload({ ok: true, quickNote: result.data });
          },
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  };
}
