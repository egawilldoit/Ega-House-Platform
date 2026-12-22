import { listTimerHistory, type McpTimerListInput } from "../timer-history";
export type { McpTimerListInput } from "../timer-history";
import type { AuthInfo, CallToolResult } from "@modelcontextprotocol/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  applicationSuccess,
  createAuthenticatedActor,
  resolveTimeContext,
  resolveTimerWorkBlock,
  startTaskSession,
  logPastTaskSession,
  updateTaskSessionTiming,
  stopTaskSession,
  TIMER_ALREADY_RUNNING_MESSAGE,
  TIMER_NO_OPEN_SESSION_MATCH_MESSAGE,
  TIMER_SESSION_NO_LONGER_RUNNING_MESSAGE,
  TIMER_SESSION_OVERLAP_MESSAGE,
  TIMER_TASK_UNAVAILABLE_MESSAGE,
} from "@ega/application";
import { SupabaseTimeContextRepository, SupabaseTimerSessionRepository, SupabaseTodayReadPort } from "@ega/data-access";

import type { McpDatabase } from "@/lib/mcp/mcp-database.types";
import { McpToolAuthorizationError, requireMcpPermission } from "@/lib/mcp/tool-authorization";

export type McpWriteModuleDeps = {
  createUserClient: (accessToken: string) => SupabaseClient<McpDatabase>;
};

export type McpTimerStartInput = Readonly<{
  taskId: string;
  operationId?: string;
  workBlockId?: string;
  switchFromSessionId?: string;
  startedAt?: string;
}>;

export type McpTimerStopInput = Readonly<{
  sessionId: string;
  operationId?: string;
  handoffNote?: string | null;
  endedAt?: string;
}>;

export type McpTimerLogInput = Readonly<{ taskId: string; startedAt: string; endedAt: string; timezone?: string; handoffNote?: string | null; operationId: string }>;
export type McpTimerUpdateInput = Readonly<{ sessionId: string; startedAt: string; endedAt: string; handoffNote?: string | null; operationId: string }>;

export type McpTimerModuleHandlers = {
  logTimerSession(authInfo: AuthInfo | undefined, input: McpTimerLogInput): Promise<CallToolResult>;
  updateTimerSession(authInfo: AuthInfo | undefined, input: McpTimerUpdateInput): Promise<CallToolResult>;
  listTimerSessions(
    authInfo: AuthInfo | undefined,
    input?: McpTimerListInput,
  ): Promise<CallToolResult>;
  startTimer(authInfo: AuthInfo | undefined, input: McpTimerStartInput): Promise<CallToolResult>;
  stopTimer(authInfo: AuthInfo | undefined, input: McpTimerStopInput): Promise<CallToolResult>;
};

type ToolPayload = {
  ok: boolean;
  error?: { code: string; message: string };
  [key: string]: unknown;
};

const DEPENDENCY_UNAVAILABLE_MESSAGE = "EGA House data is temporarily unavailable.";
const WRITES_DISABLED_SNIPPET = "writes are disabled";

function resultFromPayload(payload: ToolPayload): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function errorResult(error: { code: string; message: string }): CallToolResult {
  return {
    ...resultFromPayload({ ok: false, error }),
    isError: true,
  };
}

function isWritesDisabledError(error: unknown): error is Error {
  return error instanceof Error && error.message.includes(WRITES_DISABLED_SNIPPET);
}

/**
 * Map a canonical timer ApplicationResult failure onto a protocol error code
 * without duplicating the canonical wording. Unrecognized canonical business
 * failures (for example task eligibility rejections) surface verbatim.
 */
function mapCanonicalTimerFailure(errorMessage: string): { code: string; message: string } {
  if (
    errorMessage === TIMER_ALREADY_RUNNING_MESSAGE
    || errorMessage === TIMER_SESSION_NO_LONGER_RUNNING_MESSAGE
    || errorMessage === TIMER_SESSION_OVERLAP_MESSAGE
  ) {
    return { code: "CONFLICT", message: errorMessage };
  }
  if (
    errorMessage === TIMER_TASK_UNAVAILABLE_MESSAGE
    || errorMessage === TIMER_NO_OPEN_SESSION_MATCH_MESSAGE
  ) {
    return { code: "NOT_FOUND", message: errorMessage };
  }
  if (errorMessage.startsWith("Unable to ")) {
    return { code: "DEPENDENCY_UNAVAILABLE", message: DEPENDENCY_UNAVAILABLE_MESSAGE };
  }
  return { code: "INVALID_ARGUMENT", message: errorMessage };
}

function mapModuleError(error: unknown): CallToolResult {
  if (error instanceof McpToolAuthorizationError) {
    return errorResult({ code: error.code, message: error.message });
  }
  if (isWritesDisabledError(error)) {
    return errorResult({ code: "WRITES_DISABLED", message: error.message });
  }
  return errorResult({ code: "INTERNAL_ERROR", message: "The MCP tool could not complete the request." });
}

export function createMcpTimerModuleHandlers(
  dependencies: McpWriteModuleDeps,
  writesEnabled = false,
): McpTimerModuleHandlers {
  const createClient = (authInfo: AuthInfo): SupabaseClient<McpDatabase> =>
    dependencies.createUserClient(authInfo.token);

  const assertWritesEnabled = () => {
    if (!writesEnabled) {
      throw new Error("MCP writes are disabled by server configuration (MCP_WRITES_ENABLED).");
    }
  };

  const createRepository = (authInfo: AuthInfo): SupabaseTimerSessionRepository =>
    new SupabaseTimerSessionRepository(createClient(authInfo));

  return {
    async listTimerSessions(authInfo, input = {}) {
      return listTimerHistory(dependencies.createUserClient, authInfo, input);
    },

    async startTimer(authInfo, input) {
      try {
        assertWritesEnabled();
        const principal = requireMcpPermission(authInfo, "timer.create");
        const actor = createAuthenticatedActor(principal.ownerUserId);
        if (input.switchFromSessionId) requireMcpPermission(authInfo, "timer.update");
        const client = createClient(authInfo as AuthInfo);
        const repository = new SupabaseTimerSessionRepository(client);
        const { workBlockId, switchFromSessionId } = input;

        const result = await startTaskSession(actor, repository, {
          taskId: input.taskId,
          ...(switchFromSessionId ? { switchFromSessionId } : {}),
          ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
          ...(input.operationId
            ? { mcpOperationId: input.operationId, mcpClientId: principal.oauthClientId }
            : {}),
        }, workBlockId ? {
          resolveWorkBlockId: async (now) => {
            const context = await resolveTimeContext(actor, new SupabaseTimeContextRepository(client), { now });
            if (!context.ok) return context;
            const block = await resolveTimerWorkBlock(actor, new SupabaseTodayReadPort(client), {
              date: context.data.localDate,
              timezone: context.data.timezone,
              blockId: workBlockId,
            });
            return block.ok ? applicationSuccess(block.data.id) : block;
          },
        } : undefined);
        if (!result.ok) {
          return errorResult(mapCanonicalTimerFailure(result.errorMessage));
        }

        const { sessionId, taskId, startedAt, elapsedLabel, taskTitle } = result.data;
        return resultFromPayload({
          ok: true,
          session: { id: sessionId, taskId, startedAt, elapsedLabel, taskTitle, ...(result.data.workBlockId ? { workBlockId: result.data.workBlockId } : {}) },
        });
      } catch (error) {
        return mapModuleError(error);
      }
    },

    async logTimerSession(authInfo, input) {
      try {
        assertWritesEnabled();
        const principal = requireMcpPermission(authInfo, "timer.create");
        const client = createClient(authInfo as AuthInfo);
        const result = await logPastTaskSession(createAuthenticatedActor(principal.ownerUserId),
          new SupabaseTimerSessionRepository(client), new SupabaseTimeContextRepository(client), {
            ...input, mcpOperationId: input.operationId, mcpClientId: principal.oauthClientId,
          });
        return result.ok ? resultFromPayload({ ok: true, session: result.data }) : errorResult(mapCanonicalTimerFailure(result.errorMessage));
      } catch (error) { return mapModuleError(error); }
    },

    async updateTimerSession(authInfo, input) {
      try {
        assertWritesEnabled();
        const principal = requireMcpPermission(authInfo, "timer.update");
        const result = await updateTaskSessionTiming(createAuthenticatedActor(principal.ownerUserId),
          createRepository(authInfo as AuthInfo), input);
        return result.ok ? resultFromPayload({ ok: true, session: result.data }) : errorResult(mapCanonicalTimerFailure(result.errorMessage));
      } catch (error) { return mapModuleError(error); }
    },

    async stopTimer(authInfo, input) {
      try {
        assertWritesEnabled();
        const principal = requireMcpPermission(authInfo, "timer.update");
        const actor = createAuthenticatedActor(principal.ownerUserId);
        const repository = createRepository(authInfo as AuthInfo);

        const result = await stopTaskSession(actor, repository, {
          sessionId: input.sessionId,
          ...(input.handoffNote !== undefined ? { handoffNote: input.handoffNote } : {}),
          ...(input.endedAt !== undefined ? { endedAt: input.endedAt } : {}),
        });
        if (!result.ok) {
          return errorResult(mapCanonicalTimerFailure(result.errorMessage));
        }

        return resultFromPayload({
          ok: true,
          outcome: result.data.status,
          session: { id: result.data.sessionId, taskId: result.data.taskId },
        });
      } catch (error) {
        return mapModuleError(error);
      }
    },
  };
}
