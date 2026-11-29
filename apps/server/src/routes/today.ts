import { Hono, type Context } from "hono";

import {
  addTodayMeeting,
  assignTaskToBlock,
  changeWorkBlockStatus,
  clearCompletedToday,
  type ApplicationResult,
  getOperatorSnapshot,
  getTaskReadModel,
  planTaskForToday,
  removeTaskFromToday,
  resolveTimeContext,
  updateTodayTaskStatus,
} from "@ega/application";
import {
  SupabaseTasksRepository,
  SupabaseTimeContextRepository,
  SupabaseTodayReadPort,
} from "@ega/data-access";

import type { OperatorSnapshotDto } from "@ega/contracts";
import type { ServerDependencies, ServerVariables } from "../app";
import { readJsonBody } from "../app";

/**
 * Legacy mobile transports mapped "task is unavailable" failures to 404 and
 * infrastructure failures to 500. The canonical application layer reports
 * both as plain validation-style failures, so mutations probe ownership
 * first: a missing task answers 404 NOT_FOUND before any write is attempted.
 * Returns the early error Response, or null when the task is owned.
 */
async function resolveOwnedTaskOr404(
  c: Context<{ Variables: ServerVariables }>,
  actor: Parameters<typeof getTaskReadModel>[0],
  repository: SupabaseTasksRepository,
  taskId: string,
): Promise<Response | null> {
  const probe = await getTaskReadModel(actor, repository, taskId);
  if (!probe.ok) {
    return c.json({ error: { code: "INTERNAL", message: probe.errorMessage } }, 500);
  }
  if (!probe.data) {
    return c.json({ error: { code: "NOT_FOUND", message: "Task is unavailable." } }, 404);
  }
  return null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function scheduleError(c: Context<{ Variables: ServerVariables }>, result: Extract<ApplicationResult<unknown>, { ok: false }>) {
  const message = result.errorMessage;
  switch (result.code) {
    case "notFound": return c.json({ error: { code: "NOT_FOUND", message } }, 404);
    case "conflict": return c.json({ error: { code: "CONFLICT", message } }, 409);
    case "forbidden": return c.json({ error: { code: "FORBIDDEN", message } }, 403);
    case "unknown": return c.json({ error: { code: "INTERNAL", message } }, 500);
    default: return c.json({ error: { code: "VALIDATION", message } }, 400);
  }
}

export function createTodayRoutes(
  dependencies: ServerDependencies,
): Hono<{ Variables: ServerVariables }> {
  const routes = new Hono<{ Variables: ServerVariables }>();

  routes.get("/", async (c) => {
    const { actor, client } = c.var;
    const requestedTimezone = c.req.query("timezone") ?? c.req.query("tz") ?? null;
    // Canonical Operator snapshot (EGA-516): mobile Today consumes the same
    // shared snapshot as web; OperatorSnapshotDto satisfies MobileTodayResponse.
    const repository = new SupabaseTodayReadPort(client);
    const result = await getOperatorSnapshot(
      actor,
      repository,
      new SupabaseTimeContextRepository(client),
      {
        now: dependencies.now?.(),
        requestedTimezone: requestedTimezone ?? undefined,
        date: c.req.query("date"),
        scheduleRepository: repository,
      },
    );
    if (!result.ok) return c.json({ error: { code: "VALIDATION", message: result.errorMessage } }, 400);
    const { workBlockBudgets, dailySchedule, ...snapshot } = result.data;
    return c.json({
      ok: true,
      ...snapshot,
      dailySchedule: dailySchedule ? {
        ...dailySchedule,
        assignments: dailySchedule.assignments.map(({ blockId, task: { id, title, status } }) => ({
          blockId, task: { id, title, status },
        })),
      } : null,
      budgets: workBlockBudgets ?? null,
    } satisfies OperatorSnapshotDto);
  });

  async function resolveScheduleContext(c: Context<{ Variables: ServerVariables }>) {
    const result = await resolveTimeContext(c.var.actor, new SupabaseTimeContextRepository(c.var.client), {
      requestedTimezone: c.req.query("timezone") ?? c.req.query("tz"),
      now: dependencies.now?.(),
    });
    return result.ok
      ? { ok: true as const, date: result.data.localDate, timezone: result.data.timezone }
      : result;
  }

  routes.post("/blocks/:blockId/tasks", async (c) => {
    const { actor, client } = c.var;
    const blockId = c.req.param("blockId");
    const body = await readJsonBody(c);
    if (!UUID_PATTERN.test(blockId) || typeof body?.taskId !== "string" || !UUID_PATTERN.test(body.taskId)) {
      return scheduleError(c, { ok: false, errorMessage: "Valid work block and task ids are required." });
    }
    const context = await resolveScheduleContext(c);
    if (!context.ok) return scheduleError(c, context);
    const result = await assignTaskToBlock(actor, new SupabaseTodayReadPort(client), {
      date: context.date, timezone: context.timezone, blockId, taskId: body.taskId,
    });
    return result.ok ? c.json({ ok: true as const }) : scheduleError(c, result);
  });

  routes.delete("/blocks/:blockId/tasks/:taskId", async (c) => {
    const { actor, client } = c.var;
    const { blockId, taskId } = c.req.param();
    if (!UUID_PATTERN.test(blockId) || !UUID_PATTERN.test(taskId)) {
      return scheduleError(c, { ok: false, errorMessage: "Valid work block and task ids are required." });
    }
    const context = await resolveScheduleContext(c);
    if (!context.ok) return scheduleError(c, context);
    const result = await assignTaskToBlock(actor, new SupabaseTodayReadPort(client), {
      date: context.date, timezone: context.timezone, blockId: null, taskId, expectedBlockId: blockId,
    });
    return result.ok ? c.json({ ok: true as const }) : scheduleError(c, result);
  });

  routes.post("/blocks/:blockId/status", async (c) => {
    const { actor, client } = c.var;
    const blockId = c.req.param("blockId");
    const body = await readJsonBody(c);
    const action = body?.action;
    if (!UUID_PATTERN.test(blockId) || (action !== "start" && action !== "finish_early" && action !== "skip")) {
      return scheduleError(c, { ok: false, errorMessage: "Valid work block id and action are required." });
    }
    const context = await resolveScheduleContext(c);
    if (!context.ok) return scheduleError(c, context);
    const statuses = { start: "active", finish_early: "completed", skip: "skipped" } as const;
    const result = await changeWorkBlockStatus(actor, new SupabaseTodayReadPort(client), {
      date: context.date, timezone: context.timezone, blockId, status: statuses[action],
    });
    return result.ok ? c.json({ ok: true as const }) : scheduleError(c, result);
  });

  routes.post("/meetings", async (c) => {
    const { actor, client } = c.var;
    const body = await readJsonBody(c);
    if (typeof body?.title !== "string" || typeof body.startLocalTime !== "string" || typeof body.endLocalTime !== "string") {
      return scheduleError(c, { ok: false, errorMessage: "A meeting title and local start and end times are required." });
    }
    const context = await resolveScheduleContext(c);
    if (!context.ok) return scheduleError(c, context);
    const result = await addTodayMeeting(actor, new SupabaseTodayReadPort(client), {
      date: context.date, timezone: context.timezone, title: body.title,
      startLocalTime: body.startLocalTime, endLocalTime: body.endLocalTime,
    });
    return result.ok ? c.json({ ok: true as const, block: result.data }, 201) : scheduleError(c, result);
  });

  routes.post("/tasks/:id", async (c) => {
    const { actor, client } = c.var;
    const repository = new SupabaseTasksRepository(client);
    const body = await readJsonBody(c);
    const earlyResponse = await resolveOwnedTaskOr404(c, actor, repository, c.req.param("id"));
    if (earlyResponse) return earlyResponse;

    const now = dependencies.now ? dependencies.now() : new Date();
    let resolvedDate: string;
    const rawDate = body?.date != null ? String(body.date).trim() : "";
    if (rawDate) {
      resolvedDate = rawDate;
    } else {
      const requested = typeof body?.timezone === "string" ? body.timezone.trim() : null;
      const timeContextRepository = new SupabaseTimeContextRepository(client as never);
      const ctx = await resolveTimeContext(actor, timeContextRepository, {
        requestedTimezone: requested ?? undefined,
        now,
      });
      if (!ctx.ok) {
        return c.json({ error: { code: "INTERNAL", message: "Unable to resolve time context." } }, 500);
      }
      resolvedDate = ctx.data.localDate;
    }
    const result = await planTaskForToday(actor, repository, {
      taskId: c.req.param("id"),
      date: resolvedDate,
    });
    if (!result.ok) return c.json({ error: { code: "VALIDATION", message: result.errorMessage } }, 400);
    return c.json({ ok: true, taskId: result.data.id });
  });

  routes.delete("/tasks/:id", async (c) => {
    const { actor, client } = c.var;
    const repository = new SupabaseTasksRepository(client);
    const earlyResponse = await resolveOwnedTaskOr404(c, actor, repository, c.req.param("id"));
    if (earlyResponse) return earlyResponse;

    const result = await removeTaskFromToday(actor, repository, {
      taskId: c.req.param("id"),
    });
    if (!result.ok) return c.json({ error: { code: "VALIDATION", message: result.errorMessage } }, 400);
    return c.json({ ok: true, taskId: result.data.id });
  });

  routes.patch("/tasks/:id/status", async (c) => {
    const { actor, client } = c.var;
    const repository = new SupabaseTasksRepository(client);
    const body = await readJsonBody(c);
    if (!body) return c.json({ error: { code: "VALIDATION", message: "Request body must be valid JSON." } }, 400);
    if (typeof body.status !== "string") {
      return c.json({ error: { code: "VALIDATION", message: "Task status is invalid." } }, 400);
    }
    const earlyResponse = await resolveOwnedTaskOr404(c, actor, repository, c.req.param("id"));
    if (earlyResponse) return earlyResponse;

    const result = await updateTodayTaskStatus(actor, repository, {
      taskId: c.req.param("id"),
      status: body.status,
      blockedReason: body.blockedReason,
    });
    if (!result.ok) return c.json({ error: { code: "VALIDATION", message: result.errorMessage } }, 400);
    return c.json({ ok: true, taskId: result.data.id, status: result.data.status });
  });

  routes.post("/clear-completed", async (c) => {
    const { actor, client } = c.var;
    const body = (await readJsonBody(c)) ?? {};
    const now = dependencies.now ? dependencies.now() : new Date();
    let fallbackClearDate: string;
    const rawDate = body.date != null ? String(body.date).trim() : "";
    if (rawDate) {
      fallbackClearDate = rawDate;
    } else {
      const requested =
        typeof (body as Record<string, unknown>).timezone === "string" &&
        String((body as Record<string, unknown>).timezone).trim()
          ? String((body as Record<string, unknown>).timezone).trim()
          : null;
      const timeContextRepository = new SupabaseTimeContextRepository(client as never);
      const ctx = await resolveTimeContext(actor, timeContextRepository, {
        requestedTimezone: requested ?? undefined,
        now,
      });
      if (!ctx.ok) {
        return c.json({ error: { code: "INTERNAL", message: "Unable to resolve time context." } }, 500);
      }
      fallbackClearDate = ctx.data.localDate;
    }
    const result = await clearCompletedToday(actor, new SupabaseTasksRepository(client), {
      date: fallbackClearDate,
    });
    if (!result.ok) return c.json({ error: { code: "INTERNAL", message: result.errorMessage } }, 500);
    return c.json({ ok: true });
  });

  return routes;
}
