import type { AuthInfo, CallToolResult } from "@modelcontextprotocol/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAuthenticatedActor, resolveTimeContext } from "@ega/application";
import { getLocalDayWindow, isIsoDate, isValidIANATimeZone } from "@ega/domain/time-context";
import { SupabaseTimeContextRepository, SupabaseTimerSessionRepository } from "@ega/data-access";
import type { McpDatabase } from "./mcp-database.types";
import { McpToolAuthorizationError, requireMcpPermission } from "./tool-authorization";

export type McpTimerListInput = Readonly<{
  limit?: number; includeClosed?: boolean; from?: string; to?: string;
  timezone?: string; projectId?: string; taskId?: string;
}>;

export async function listTimerHistory(
  createClient: (accessToken: string) => SupabaseClient<McpDatabase>,
  authInfo: AuthInfo | undefined,
  input: McpTimerListInput = {},
): Promise<CallToolResult> {
  const result = (payload: Record<string, unknown>, isError = false): CallToolResult => ({
    content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload,
    ...(isError ? { isError: true } : {}),
  });
  const failure = (code: string, message: string) => result({ ok: false, error: { code, message } }, true);
  try {
    const principal = requireMcpPermission(authInfo, "timer.read");
    const actor = createAuthenticatedActor(principal.ownerUserId);
    const limit = input.limit ?? 25;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100
      || (input.from !== undefined && !isIsoDate(input.from))
      || (input.to !== undefined && !isIsoDate(input.to))
      || (input.from && input.to && input.from > input.to)
      || (input.timezone !== undefined && !isValidIANATimeZone(input.timezone))) {
      return failure("INVALID_ARGUMENT", "Choose valid dates, timezone, and limit (1–100); from must not be after to.");
    }
    const client = createClient(authInfo!.token);
    let timezone = input.timezone;
    if (input.from || input.to) {
      const context = await resolveTimeContext(actor, new SupabaseTimeContextRepository(client), { requestedTimezone: timezone });
      if (!context.ok) return failure("DEPENDENCY_UNAVAILABLE", "EGA House time context is temporarily unavailable.");
      timezone = context.data.timezone;
    }
    const includeClosed = input.includeClosed ?? Boolean(input.from || input.to);
    const sessionsResult = await new SupabaseTimerSessionRepository(client).listSessions(actor, {
      limit, includeClosed,
      ...(input.from ? { startUtcIso: getLocalDayWindow(timezone!, input.from).startUtcIso } : {}),
      ...(input.to ? { endUtcIso: getLocalDayWindow(timezone!, input.to).endUtcIso } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
    });
    if (!sessionsResult.ok) return failure("DEPENDENCY_UNAVAILABLE", "EGA House data is temporarily unavailable.");
    const sessions = [...new Map(sessionsResult.value.map((session) => [session.id, session])).values()].slice(0, limit);
    return result({ ok: true, sessions, count: sessions.length, limit,
      filters: { ...input, limit, includeClosed, ...(timezone ? { timezone } : {}) } });
  } catch (error) {
    if (error instanceof McpToolAuthorizationError) return failure(error.code, error.message);
    return failure("DEPENDENCY_UNAVAILABLE", "EGA House data is temporarily unavailable.");
  }
}
