import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseCalendarTaskStatusRepository } from "../src/calendar/task-status-repository";
test("sanitized RPC adapter sends no caller owner id or credentials and hides database errors", async () => {
  const calls: unknown[] = [];
  const client = {
    rpc: async (name: string, args: unknown) => {
      calls.push({ name, args });
      return { data: null, error: { message: "SECRET_TOKEN" } };
    },
  };
  const repository = new SupabaseCalendarTaskStatusRepository(client as unknown as SupabaseClient);
  const result = await repository.getStatus(
    { userId: "owner" },
    { taskId: "task", onlyFailed: true, limit: 5 },
  );
  assert.deepEqual(calls, [
    {
      name: "mcp_get_calendar_sync_status",
      args: { p_task_id: "task", p_only_failed: true, p_limit: 5 },
    },
  ]);
  assert.equal(JSON.stringify(result).includes("SECRET"), false);
  await repository.retry({ userId: "owner" }, "task");
  assert.deepEqual(calls[1], { name: "mcp_retry_calendar_sync", args: { p_task_id: "task" } });
});
test("conflict lookup uses half-open overlap and owner boundaries with zero mutations", async () => {
  const calls: unknown[] = [];
  const builder = {
    select: (columns: string) => {
      calls.push(["select", columns]);
      return builder;
    },
    eq: (column: string, value: string) => {
      calls.push(["eq", column, value]);
      return builder;
    },
    neq: (column: string, value: string) => {
      calls.push(["neq", column, value]);
      return builder;
    },
    is: (column: string, value: null) => {
      calls.push(["is", column, value]);
      return builder;
    },
    not: (column: string, operator: string, value: unknown) => {
      calls.push(["not", column, operator, value]);
      return builder;
    },
    lt: (column: string, value: string) => {
      calls.push(["lt", column, value]);
      return builder;
    },
    gt: (column: string, value: string) => {
      calls.push(["gt", column, value]);
      return builder;
    },
    order: async () => ({
      data: [{ id: "other", title: "Other", scheduled_start_at: "start", scheduled_end_at: "end" }],
      error: null,
    }),
  };
  const repository = new SupabaseCalendarTaskStatusRepository({
    from: () => builder,
  } as unknown as SupabaseClient);
  const result = await repository.findConflicts({ userId: "owner" }, "task", "start", "end");
  assert.ok(result.ok);
  assert.equal(result.value[0].taskId, "other");
  assert.ok(
    calls.some((c) => JSON.stringify(c) === JSON.stringify(["eq", "owner_user_id", "owner"])),
  );
  assert.ok(
    calls.some((c) => JSON.stringify(c) === JSON.stringify(["lt", "scheduled_start_at", "end"])),
  );
  assert.ok(
    calls.some((c) => JSON.stringify(c) === JSON.stringify(["gt", "scheduled_end_at", "start"])),
  );
});

test("conflict lookup excludes overlapping done and canceled tasks", async () => {
  type Row = {
    id: string;
    owner_user_id: string;
    status: string;
    archived_at: string | null;
    scheduled_start_at: string;
    scheduled_end_at: string;
  };
  const row = (id: string, status: string, archived_at: string | null = null): Row => ({
    id,
    owner_user_id: "owner",
    status,
    archived_at,
    scheduled_start_at: "2026-01-01T10:00:00Z",
    scheduled_end_at: "2026-01-01T11:00:00Z",
  });
  const rows: Row[] = [
    row("todo", "todo"),
    row("in_progress", "in_progress"),
    row("blocked", "blocked"),
    row("review", "review"),
    row("done", "done"),
    row("canceled", "canceled"),
    row("archived", "todo", "2026-01-01T10:00:00Z"),
  ];
  const filters: Array<(row: Row) => boolean> = [];
  const builder = {
    select: () => builder,
    eq: (column: keyof Row, value: unknown) => {
      filters.push((row) => row[column] === value);
      return builder;
    },
    neq: (column: keyof Row, value: unknown) => {
      filters.push((row) => row[column] !== value);
      return builder;
    },
    is: (column: keyof Row, value: unknown) => {
      filters.push((row) => (value === null ? row[column] === null : row[column] === value));
      return builder;
    },
    not: (column: keyof Row, operator: string, value: unknown) => {
      if (operator === "in" && typeof value === "string") {
        const excluded = value.replace(/^\(|\)$/g, "").split(",").map((entry) => entry.replace(/"/g, ""));
        filters.push((row) => !excluded.includes(String(row[column])));
      }
      return builder;
    },
    lt: (column: keyof Row, value: string) => {
      filters.push((row) => String(row[column]) < value);
      return builder;
    },
    gt: (column: keyof Row, value: string) => {
      filters.push((row) => String(row[column]) > value);
      return builder;
    },
    order: async () => ({
      data: rows.filter((row) => filters.every((filter) => filter(row))),
      error: null,
    }),
  };
  const repository = new SupabaseCalendarTaskStatusRepository({
    from: () => builder,
  } as unknown as SupabaseClient);
  const result = await repository.findConflicts(
    { userId: "owner" },
    "self",
    "2026-01-01T10:30:00Z",
    "2026-01-01T11:30:00Z",
  );
  assert.ok(result.ok);
  assert.deepEqual(
    result.value.map((conflict) => conflict.taskId).sort(),
    ["blocked", "in_progress", "review", "todo"],
  );
});
