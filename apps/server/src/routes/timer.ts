import { Hono, type Context } from "hono";

import {
  getTimerWorkspace,
  listTimerSessions,
  logPastTaskSession,
  resolveTimeContext,
  resolveTimerWorkBlock,
  startTaskSession,
  stopTaskSession,
  TIMER_ALREADY_RUNNING_MESSAGE,
  TIMER_NO_OPEN_SESSION_MATCH_MESSAGE,
  TIMER_SESSION_ID_REQUIRED_MESSAGE,
  TIMER_SESSION_NO_LONGER_RUNNING_MESSAGE,
  TIMER_SESSION_OVERLAP_MESSAGE,
  toTimerSessionItem,
} from "@ega/application";
import type {
  LogTimerSessionResponse,
  TimerSessionListResponse,
} from "@ega/contracts/mobile";
import {
  SupabaseTimeContextRepository,
  SupabaseTodayReadPort,
  SupabaseTimerSessionRepository,
} from "@ega/data-access";

import type { ServerDependencies, ServerVariables } from "../app";
import { readJsonBody } from "../app";

// Mirrors the MCP stop-timer schema (`z.string().uuid()`), so a malformed id is
// rejected at the transport boundary instead of reaching PostgREST and being
// reported as a dependency failure.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TIMER_SESSION_ID_INVALID_MESSAGE = "Invalid timer session id.";

export function createTimerRoutes(
  dependencies: ServerDependencies,
): Hono<{ Variables: ServerVariables }> {
  const routes = new Hono<{ Variables: ServerVariables }>();

  routes.get("/sessions", async (c) => {
    const { actor, client } = c.var;
    const result = await listTimerSessions(
      actor,
      new SupabaseTimerSessionRepository(client),
      { from: c.req.query("from"), to: c.req.query("to") },
    );
    if (!result.ok) {
      const validation = result.code === "validation";
      return c.json(
        { error: { code: validation ? "VALIDATION" : "INTERNAL", message: result.errorMessage } },
        validation ? 400 : 500,
      );
    }
    const response: TimerSessionListResponse = { sessions: result.data };
    return c.json(response);
  });

  routes.post("/sessions", async (c) => {
    const { actor, client } = c.var;
    const body = await readJsonBody(c);
    if (!body) {
      return c.json(
        { error: { code: "VALIDATION", message: "Request body must be valid JSON." } },
        400,
      );
    }
    const taskId = typeof body.taskId === "string" ? body.taskId.trim() : "";
    if (!UUID_PATTERN.test(taskId)) {
      return c.json(
        { error: { code: "VALIDATION", message: "Invalid task id." } },
        400,
      );
    }
    const startedAt = body.startedAt;
    const endedAt = body.endedAt;
    if (typeof startedAt !== "string" || typeof endedAt !== "string") {
      return c.json(
        {
          error: {
            code: "VALIDATION",
            message: "Start and end must be valid ISO timestamps with an explicit timezone offset or Z.",
          },
        },
        400,
      );
    }
    const result = await logPastTaskSession(
      actor,
      new SupabaseTimerSessionRepository(client),
      new SupabaseTimeContextRepository(client as never),
      { taskId, startedAt, endedAt },
      { now: dependencies.now?.() },
    );
    if (!result.ok) {
      if (result.code === "conflict" || result.errorMessage === TIMER_SESSION_OVERLAP_MESSAGE) {
        return c.json(
          { error: { code: "CONFLICT", message: result.errorMessage } },
          409,
        );
      }
      if (result.errorMessage.startsWith("Unable to ")) {
        return c.json(
          { error: { code: "INTERNAL", message: result.errorMessage } },
          500,
        );
      }
      return c.json(
        { error: { code: "VALIDATION", message: result.errorMessage } },
        400,
      );
    }
    const response: LogTimerSessionResponse = {
      ok: true,
      session: toTimerSessionItem(result.data),
    };
    return c.json(response, 201);
  });

  routes.get("/workspace", async (c) => {
    const { actor, client } = c.var;
    const timezone = c.req.query("timezone") ?? c.req.query("tz") ?? null;
    const result = await getTimerWorkspace(
      actor,
      new SupabaseTimerSessionRepository(client),
      new SupabaseTimeContextRepository(client as never),
      { now: dependencies.now?.(), timezone: timezone ?? undefined },
    );
    if (!result.ok) return c.json({ error: { code: "INTERNAL", message: result.errorMessage } }, 500);
    return c.json(result.data);
  });

  async function start(c: Context<{ Variables: ServerVariables }>, switching: boolean) {
    const { actor, client } = c.var;
    const body = await readJsonBody(c);
    if (!body) return c.json({ error: { code: "VALIDATION", message: "Request body must be valid JSON." } }, 400);

    const now = dependencies.now?.() ?? new Date();
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    if (switching && !UUID_PATTERN.test(sessionId)) {
      return c.json({ error: { code: "VALIDATION", message: TIMER_SESSION_ID_INVALID_MESSAGE } }, 400);
    }
    const startedAt = body.startedAt;
    if (startedAt !== undefined && typeof startedAt !== "string") {
      return c.json(
        { error: { code: "VALIDATION", message: "Start time must be an ISO timestamp string." } },
        400,
      );
    }
    let workBlockId: string | undefined;
    if (body.workBlockId !== undefined) {
      if (typeof body.workBlockId !== "string" || !UUID_PATTERN.test(body.workBlockId)) {
        return c.json({ error: { code: "VALIDATION", message: "Invalid work block id." } }, 400);
      }
      const context = await resolveTimeContext(actor, new SupabaseTimeContextRepository(client), {
        now,
      });
      if (!context.ok) return c.json({ error: { code: "INTERNAL", message: context.errorMessage } }, 500);
      const block = await resolveTimerWorkBlock(actor, new SupabaseTodayReadPort(client), {
        date: context.data.localDate, timezone: context.data.timezone, blockId: body.workBlockId,
      });
      if (!block.ok) return c.json({ error: { code: "VALIDATION", message: block.errorMessage } }, 400);
      workBlockId = block.data.id;
    }
    const result = await startTaskSession(
      actor,
      new SupabaseTimerSessionRepository(client),
      {
        taskId: body.taskId,
        workBlockId,
        ...(startedAt !== undefined ? { startedAt } : {}),
        switchFromSessionId: switching ? sessionId : undefined,
      },
      { now },
    );
    if (!result.ok) {
      // A lost unique-index race is a state conflict, not malformed input.
      const conflict = result.errorMessage === TIMER_ALREADY_RUNNING_MESSAGE ||
        result.errorMessage === TIMER_SESSION_NO_LONGER_RUNNING_MESSAGE ||
        result.errorMessage === TIMER_NO_OPEN_SESSION_MATCH_MESSAGE ||
        result.errorMessage === TIMER_SESSION_OVERLAP_MESSAGE;
      return c.json(
        { error: { code: conflict ? "CONFLICT" : "VALIDATION", message: result.errorMessage } },
        conflict ? 409 : 400,
      );
    }
    return c.json({ ok: true, activeSession: result.data }, 201);
  }

  routes.post("/start", (c) => start(c, false));
  routes.post("/switch", (c) => start(c, true));

  routes.post("/stop", async (c) => {
    const { actor, client } = c.var;
    const body = await readJsonBody(c);
    const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
    if (!body || !sessionId) {
      return c.json(
        { error: { code: "VALIDATION", message: TIMER_SESSION_ID_REQUIRED_MESSAGE } },
        400,
      );
    }
    if (!UUID_PATTERN.test(sessionId)) {
      return c.json(
        { error: { code: "VALIDATION", message: TIMER_SESSION_ID_INVALID_MESSAGE } },
        400,
      );
    }
    const endedAt = body.endedAt;
    if (endedAt !== undefined && typeof endedAt !== "string") {
      return c.json(
        { error: { code: "VALIDATION", message: "End time must be an ISO timestamp string." } },
        400,
      );
    }

    const result = await stopTaskSession(
      actor,
      new SupabaseTimerSessionRepository(client),
      {
        sessionId,
        ...(endedAt !== undefined ? { endedAt } : {}),
      },
      { now: dependencies.now?.() },
    );
    if (!result.ok) {
      // An id that is not an open session for this owner is not-found, and a
      // fenced finalize that leaves the same session open is a state conflict,
      // mirroring the MCP timer mapping.
      if (result.errorMessage === TIMER_NO_OPEN_SESSION_MATCH_MESSAGE) {
        return c.json(
          { error: { code: "NOT_FOUND", message: result.errorMessage } },
          404,
        );
      }
      if (result.errorMessage === TIMER_SESSION_NO_LONGER_RUNNING_MESSAGE) {
        return c.json(
          { error: { code: "CONFLICT", message: result.errorMessage } },
          409,
        );
      }
      return c.json(
        { error: { code: "VALIDATION", message: result.errorMessage } },
        400,
      );
    }
    return c.json({
      ok: true,
      sessionId: result.data.sessionId,
      taskId: result.data.taskId,
      outcome: result.data.status,
    });
  });

  return routes;
}
