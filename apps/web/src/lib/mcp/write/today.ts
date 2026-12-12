import type { AuthInfo, CallToolResult } from "@modelcontextprotocol/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  addTodayMeeting,
  applyTodayPlanChanges,
  assignTaskToBlock,
  changeWorkBlockStatus,
  clearCompletedToday,
  getDailySchedule,
  previewTodayPlanChanges,
  resolveTimeContext,
  createAuthenticatedActorFromIdentity,
  getTodayPlan,
  planTaskForToday,
  removeTaskFromToday,
  updateTodayTaskStatus,
  type TaskRecord,
  type TodayPlan,
  type TodayPlanPreview,
  type TodayTaskRepository,
} from "@ega/application";
import {
  SupabaseTasksRepository,
  SupabaseTimeContextRepository,
  SupabaseTodayReadPort,
} from "@ega/data-access";

import { isIsoDate, isValidIANATimeZone } from "@ega/domain/time-context";

import { readPrincipalFromAuthInfo } from "@/lib/mcp/auth-info";
import type { McpDatabase } from "@/lib/mcp/mcp-database.types";
import type { McpMutationBinding } from "@/lib/mcp/mrtr-binding";
import type { McpPrincipal } from "@/lib/mcp/principal";
import { McpToolAuthorizationError, requireMcpPermission } from "@/lib/mcp/tool-authorization";

export type ClearCompletedMrtr = {
  firstRound(
    input: { date: string; operationId: string },
    principal: McpPrincipal,
  ): Promise<CallToolResult | unknown>;
  verifySecondRound(
    ctx: unknown,
    input: { date: string; operationId: string },
    principal: McpPrincipal,
  ): Promise<void>;
};

export type McpApplyTodayPlanInput = {
  date?: string;
  timezone?: string;
  addTaskIds?: string[];
  removeTaskIds?: string[];
  blockAssignments?: Array<{ taskId: string; blockId: string | null }>;
  useSuggestedProposal?: boolean;
  expectedPlanFingerprint?: string;
  operationId: string;
};

export type ApplyTodayPlanMrtr = {
  firstRound(args: {
    input: McpApplyTodayPlanInput;
    principal: McpPrincipal;
    targetDate: string;
    preview: TodayPlanPreview;
  }): Promise<CallToolResult | unknown>;
  verifySecondRound(
    ctx: unknown,
    input: McpApplyTodayPlanInput,
    principal: McpPrincipal,
    targetDate: string,
  ): Promise<void>;
};

/** Canonical semantic shape binding the MRTR argsHash and the idempotency receipt. */
export function applyTodayPlanSemanticInput(input: McpApplyTodayPlanInput): Record<string, unknown> {
  const ids = (values?: readonly string[]) =>
    [...new Set((values ?? []).map((value) => String(value).trim()).filter(Boolean))].sort();
  return {
    date: input.date ?? null,
    timezone: input.timezone ?? null,
    addTaskIds: ids(input.addTaskIds),
    removeTaskIds: ids(input.removeTaskIds),
    blockAssignments: (input.blockAssignments ?? [])
      .map((entry) => ({ blockId: entry.blockId ?? null, taskId: entry.taskId }))
      .sort((a, b) => String(a.taskId).localeCompare(String(b.taskId))),
    useSuggestedProposal: input.useSuggestedProposal ?? false,
    expectedPlanFingerprint: input.expectedPlanFingerprint ?? null,
  };
}

export type McpWriteModuleDeps = {
  createUserClient: (accessToken: string) => SupabaseClient<McpDatabase>;
  clearCompletedMrtr: ClearCompletedMrtr;
  readVerifiedClearCompletedState: (ctx: unknown) => unknown | undefined;
  applyPlanMrtr?: ApplyTodayPlanMrtr;
  readVerifiedApplyPlanState?: (ctx: unknown) => unknown | undefined;
};

export type McpTodayBlockAssignmentInput = {
  taskId: string;
  blockId: string;
  date: string;
  action: "assign" | "unassign";
};

type ToolPayload = Record<string, unknown>;

type ToolErrorPayload = {
  ok: false;
  error: { code: string; message: string };
};

function resultFromPayload(payload: ToolPayload): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function errorResult(error: unknown): CallToolResult {
  let payload: ToolErrorPayload;
  if (error instanceof McpToolAuthorizationError) {
    payload = { ok: false, error: { code: error.code, message: error.message } };
  } else {
    payload = {
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "The MCP tool could not complete the request.",
      },
    };
  }
  return { ...resultFromPayload(payload as unknown as ToolPayload), isError: true };
}

function applicationErrorResult(errorMessage: string): CallToolResult {
  const payload: ToolErrorPayload = {
    ok: false,
    error: { code: "APPLICATION_ERROR", message: errorMessage },
  };
  return { ...resultFromPayload(payload as unknown as ToolPayload), isError: true };
}

function conflictErrorResult(message: string): CallToolResult {
  const payload: ToolErrorPayload = {
    ok: false,
    error: { code: "CONFLICT", message },
  };
  return { ...resultFromPayload(payload as unknown as ToolPayload), isError: true };
}

type ResolvedDateTimezone =
  | { ok: true; date: string; timezone: string }
  | { ok: false; result: CallToolResult };

async function resolveDateTimezone(
  actor: ReturnType<typeof actorFor>,
  client: SupabaseClient<McpDatabase>,
  input: { date?: string; timezone?: string },
): Promise<ResolvedDateTimezone> {
  if (input.date !== undefined && !isIsoDate(input.date)) {
    return { ok: false, result: applicationErrorResult("Date must be a real calendar date.") };
  }
  if (input.timezone !== undefined && !isValidIANATimeZone(input.timezone)) {
    return { ok: false, result: applicationErrorResult("Timezone is invalid.") };
  }
  const context = await resolveTimeContext(actor, new SupabaseTimeContextRepository(client), {
    requestedTimezone: input.timezone,
  });
  if (!context.ok) return { ok: false, result: applicationErrorResult(context.errorMessage) };
  return { ok: true, date: input.date ?? context.data.localDate, timezone: context.data.timezone };
}

function asToolResult(value: unknown): CallToolResult {
  if (
    value
    && typeof value === "object"
    && (
      Array.isArray((value as { content?: unknown }).content)
      || (value as { resultType?: unknown }).resultType === "input_required"
    )
  ) {
    return value as CallToolResult;
  }
  return resultFromPayload({ ok: true, pendingConfirmation: value });
}

function requirePrincipal(authInfo: AuthInfo | undefined): McpPrincipal {
  if (!authInfo) {
    throw new McpToolAuthorizationError(
      "UNAUTHENTICATED",
      "Authentication is required for this tool.",
    );
  }
  try {
    return readPrincipalFromAuthInfo(authInfo);
  } catch {
    throw new McpToolAuthorizationError(
      "UNAUTHENTICATED",
      "Authentication is required for this tool.",
    );
  }
}

function actorFor(principal: McpPrincipal) {
  return createAuthenticatedActorFromIdentity({ id: principal.ownerUserId });
}

function toPlanPayload(plan: TodayPlan): ToolPayload {
  return {
    ok: true,
    today: plan.date,
    sections: plan.sections,
    suggestions: plan.suggestions,
    summary: plan.summary,
    activeTimer: plan.activeTimer,
  };
}

function toTaskPayload(task: TaskRecord): ToolPayload {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    priority: task.priority,
    projectId: task.projectId,
    goalId: task.goalId,
    plannedForDate: task.plannedForDate,
    dueDate: task.dueDate,
    blockedReason: task.blockedReason,
    updatedAt: task.updatedAt,
  };
}

function todayRepositoryFor(deps: McpWriteModuleDeps, authInfo: AuthInfo): TodayTaskRepository {
  return new SupabaseTasksRepository(deps.createUserClient(authInfo.token));
}

export function createMcpTodayWriteHandlers(deps: McpWriteModuleDeps) {
  return {
    async getTodayPlan(
      authInfo: AuthInfo | undefined,
      input: { date?: string },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.read");
        requirePrincipal(authInfo);
        const client = deps.createUserClient(authInfo!.token);
        const port = new SupabaseTodayReadPort(client);
        const result = await getTodayPlan(
          actorFor(principal),
          port,
          new SupabaseTimeContextRepository(client as never),
          { date: input.date },
        );
        if (!result.ok) return applicationErrorResult(result.errorMessage);
        return resultFromPayload(toPlanPayload(result.data));
      } catch (error) {
        return errorResult(error);
      }
    },

    async planTaskForToday(
      authInfo: AuthInfo | undefined,
      input: { taskId: string; date: string },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.update");
        requirePrincipal(authInfo);
        const repository = todayRepositoryFor(deps, authInfo!);
        const result = await planTaskForToday(actorFor(principal), repository, {
          taskId: input.taskId,
          date: input.date,
        });
        if (!result.ok) return applicationErrorResult(result.errorMessage);
        return resultFromPayload({ ok: true, task: toTaskPayload(result.data) });
      } catch (error) {
        return errorResult(error);
      }
    },

    async setTodayBlockAssignment(
      authInfo: AuthInfo | undefined,
      input: McpTodayBlockAssignmentInput,
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.update");
        if (!isIsoDate(input.date)) return applicationErrorResult("Date must be a real calendar date.");
        const actor = actorFor(principal);
        const client = deps.createUserClient(authInfo!.token);
        const context = await resolveTimeContext(actor, new SupabaseTimeContextRepository(client));
        if (!context.ok) return applicationErrorResult(context.errorMessage);
        const result = await assignTaskToBlock(actor, new SupabaseTodayReadPort(client), {
          date: input.date,
          timezone: context.data.timezone,
          taskId: input.taskId,
          blockId: input.action === "assign" ? input.blockId : null,
          expectedBlockId: input.action === "unassign" ? input.blockId : undefined,
        });
        if (!result.ok) return applicationErrorResult(result.errorMessage);
        return resultFromPayload({ ok: true });
      } catch (error) {
        return errorResult(error);
      }
    },

    async removeTaskFromToday(
      authInfo: AuthInfo | undefined,
      input: { taskId: string },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.update");
        requirePrincipal(authInfo);
        const repository = todayRepositoryFor(deps, authInfo!);
        const result = await removeTaskFromToday(actorFor(principal), repository, {
          taskId: input.taskId,
        });
        if (!result.ok) return applicationErrorResult(result.errorMessage);
        return resultFromPayload({ ok: true, task: toTaskPayload(result.data) });
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateTodayTaskStatus(
      authInfo: AuthInfo | undefined,
      input: { taskId: string; status: string; blockedReason?: string | null },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.update");
        requirePrincipal(authInfo);
        const repository = todayRepositoryFor(deps, authInfo!);
        const result = await updateTodayTaskStatus(actorFor(principal), repository, {
          taskId: input.taskId,
          status: input.status,
          blockedReason: input.blockedReason,
        });
        if (!result.ok) return applicationErrorResult(result.errorMessage);
        return resultFromPayload({ ok: true, task: toTaskPayload(result.data) });
      } catch (error) {
        return errorResult(error);
      }
    },

    async clearCompletedToday(
      authInfo: AuthInfo | undefined,
      input: { date: string; operationId: string },
      ctx?: unknown,
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.update");
        requirePrincipal(authInfo);
        const verifiedState = deps.readVerifiedClearCompletedState(ctx);
        if (!verifiedState) {
          const pending = await deps.clearCompletedMrtr.firstRound(
            { date: input.date, operationId: input.operationId },
            principal,
          );
          return asToolResult(pending);
        }
        await deps.clearCompletedMrtr.verifySecondRound(
          ctx,
          { date: input.date, operationId: input.operationId },
          principal,
        );
        requireMcpPermission(authInfo, "today.update");
        const repository = todayRepositoryFor(deps, authInfo!);
        const result = await clearCompletedToday(actorFor(principal), repository, {
          date: input.date,
        });
        if (!result.ok) return applicationErrorResult(result.errorMessage);
        return resultFromPayload({ ok: true, clearedCount: result.data.clearedCount });
      } catch (error) {
        return errorResult(error);
      }
    },

    async previewTodayPlan(
      authInfo: AuthInfo | undefined,
      input: Omit<McpApplyTodayPlanInput, "operationId">,
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.read");
        requirePrincipal(authInfo);
        const client = deps.createUserClient(authInfo!.token);
        const port = new SupabaseTodayReadPort(client);
        const result = await previewTodayPlanChanges(actorFor(principal), {
          todayPort: port,
          timeContextRepository: new SupabaseTimeContextRepository(client),
          scheduleRepository: port,
          taskLookup: new SupabaseTasksRepository(client),
        }, input);
        if (!result.ok) return applicationErrorResult(result.errorMessage);
        return resultFromPayload({ ok: true, ...result.data });
      } catch (error) {
        return errorResult(error);
      }
    },

    /**
     * MRTR-protected Today plan apply. Round 1 runs the read-only preview and
     * mints signed state; round 2 verifies state, then applies inside the
     * caller's exclusive-mutation receipt. Zero writes before confirmation.
     */
    async applyTodayPlan(
      authInfo: AuthInfo | undefined,
      input: McpApplyTodayPlanInput,
      ctx?: unknown,
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.update");
        requirePrincipal(authInfo);
        const actor = actorFor(principal);
        const client = deps.createUserClient(authInfo!.token);
        const port = new SupabaseTodayReadPort(client);
        const timeContextRepository = new SupabaseTimeContextRepository(client);
        const verifiedState = deps.readVerifiedApplyPlanState?.(ctx);
        if (!verifiedState) {
          if (!deps.applyPlanMrtr) return applicationErrorResult("MCP confirmation signing is not configured.");
          const preview = await previewTodayPlanChanges(actor, {
            todayPort: port,
            timeContextRepository,
            scheduleRepository: port,
            taskLookup: new SupabaseTasksRepository(client),
          }, input);
          if (!preview.ok) return applicationErrorResult(preview.errorMessage);
          const pending = await deps.applyPlanMrtr.firstRound({
            input,
            principal,
            targetDate: preview.data.date,
            preview: preview.data,
          });
          return asToolResult(pending);
        }
        const resolved = await resolveDateTimezone(actor, client, input);
        if (!resolved.ok) return resolved.result;
        await deps.applyPlanMrtr?.verifySecondRound(ctx, input, principal, resolved.date);
        requireMcpPermission(authInfo, "today.update");
        const signedPlanFingerprint = (verifiedState as McpMutationBinding | undefined)?.planFingerprint;
        if (signedPlanFingerprint) {
          // Round 2 rebuilds the preview from current state. When the approved
          // plan fingerprint no longer matches, applying would add/move tasks
          // the operator never saw; refuse before any mutation.
          const current = await previewTodayPlanChanges(actor, {
            todayPort: port,
            timeContextRepository,
            scheduleRepository: port,
            taskLookup: new SupabaseTasksRepository(client),
          }, input);
          if (!current.ok) return applicationErrorResult(current.errorMessage);
          if (current.data.planFingerprint !== signedPlanFingerprint) {
            return conflictErrorResult(
              "Today plan changed since preview; preview again before applying.",
            );
          }
        }
        const tasksRepo = todayRepositoryFor(deps, authInfo!);
        const result = await applyTodayPlanChanges(actor, {
          todayPort: port,
          timeContextRepository,
          todayTaskRepository: tasksRepo,
          scheduleRepository: port,
          taskLookup: new SupabaseTasksRepository(client),
        }, {
          ...input,
          // The signed round-1 fingerprint is authoritative and also closes the
          // window between this check and the canonical apply recompute.
          ...(signedPlanFingerprint ? { expectedPlanFingerprint: signedPlanFingerprint } : {}),
        });
        if (!result.ok) {
          return result.code === "conflict"
            ? conflictErrorResult(result.errorMessage)
            : applicationErrorResult(result.errorMessage);
        }
        return resultFromPayload({ ok: true, ...result.data });
      } catch (error) {
        return errorResult(error);
      }
    },

    async updateTodayWorkBlockStatus(
      authInfo: AuthInfo | undefined,
      input: {
        date?: string;
        timezone?: string;
        blockId: string;
        status: "active" | "completed" | "skipped";
      },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.update");
        requirePrincipal(authInfo);
        const actor = actorFor(principal);
        const client = deps.createUserClient(authInfo!.token);
        const resolved = await resolveDateTimezone(actor, client, input);
        if (!resolved.ok) return resolved.result;
        const port = new SupabaseTodayReadPort(client);
        if (input.status === "completed" || input.status === "skipped") {
          let blockIdToCheck = input.blockId;
          const schedule = await getDailySchedule(actor, port, resolved);
          if (schedule.ok) {
            const block = schedule.data.blocks.find(
              (candidate) => candidate.id === input.blockId || candidate.routineBlockId === input.blockId,
            );
            if (block) blockIdToCheck = block.id;
          }
          const active = await client
            .from("task_sessions")
            .select("id")
            .eq("owner_user_id", principal.ownerUserId)
            .eq("work_block_id", blockIdToCheck)
            .is("ended_at", null)
            .maybeSingle();
          if (active.error) return applicationErrorResult("Unable to check the session timer.");
          if (active.data) return conflictErrorResult("Stop the active timer on this work block first.");
        }
        const result = await changeWorkBlockStatus(actor, port, {
          ...resolved,
          blockId: input.blockId,
          status: input.status,
        });
        if (!result.ok) {
          return result.code === "conflict"
            ? conflictErrorResult(result.errorMessage)
            : applicationErrorResult(result.errorMessage);
        }
        return resultFromPayload({ ok: true, blockId: input.blockId, status: input.status, date: resolved.date });
      } catch (error) {
        return errorResult(error);
      }
    },

    async addTodayMeeting(
      authInfo: AuthInfo | undefined,
      input: {
        date?: string;
        timezone?: string;
        title: string;
        startLocalTime: string;
        endLocalTime: string;
      },
    ): Promise<CallToolResult> {
      try {
        const principal = requireMcpPermission(authInfo, "today.update");
        requirePrincipal(authInfo);
        const actor = actorFor(principal);
        const client = deps.createUserClient(authInfo!.token);
        const resolved = await resolveDateTimezone(actor, client, input);
        if (!resolved.ok) return resolved.result;
        const result = await addTodayMeeting(actor, new SupabaseTodayReadPort(client), {
          ...resolved,
          title: input.title,
          startLocalTime: input.startLocalTime,
          endLocalTime: input.endLocalTime,
        });
        if (!result.ok) return applicationErrorResult(result.errorMessage);
        return resultFromPayload({ ok: true, meeting: result.data });
      } catch (error) {
        return errorResult(error);
      }
    },
  };
}
