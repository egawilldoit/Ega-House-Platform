import assert from "node:assert/strict";
import test from "node:test";

import {
  archiveTask,
  cancelAndArchiveTask,
  deleteTaskSafely,
  getTasksWorkspaceData,
  unarchiveTask,
  updateTaskInline,
  validateTaskInlineUpdateInput,
} from "./task-service";

type TaskRow = {
  id: string;
  owner_user_id?: string;
  title: string;
  status: string;
  calendar_event_id?: string | null;
  archived_at: string | null;
  archived_by: string | null;
  updated_at: string;
  focus_rank: number | null;
};

type SessionRow = {
  id: string;
  task_id: string;
  ended_at: string | null;
};

function createQueryMock(table: string, state: MockState) {
  const filters: Array<{ column: string; operator: "eq" | "is" | "not_is" | "in"; value: unknown }> = [];
  let mutation: Record<string, unknown> | null = null;

  const query = {
    select(columns: string) {
      state.selects.push({ table, columns });
      return query;
    },
    update(payload: Record<string, unknown>) {
      mutation = payload;
      state.updates.push({ table, payload });
      return query;
    },
    delete() {
      state.deletes.push(table);
      state.operations.push(`delete:${table}`);
      return query;
    },
    insert(payload: unknown) {
      state.inserts.push({ table, payload });
      state.operations.push(`insert:${table}`);
      return query;
    },
    eq(column: string, value: unknown) {
      filters.push({ column, operator: "eq", value });
      return query;
    },
    is(column: string, value: unknown) {
      filters.push({ column, operator: "is", value });
      return query;
    },
    not(column: string, operator: string, value: unknown) {
      if (operator === "is") {
        filters.push({ column, operator: "not_is", value });
      }
      return query;
    },
    in(column: string, values: unknown[]) {
      filters.push({ column, operator: "in", value: values });
      return query;
    },
    order() {
      return query;
    },
    limit() {
      return query;
    },
    range() {
      return query;
    },
    maybeSingle() {
      const rows = executeRows(table, state, filters, mutation);
      return Promise.resolve({ data: rows[0] ?? null, error: null });
    },
    // Chain methods return this plain query, so awaiting a finished chain must
    // still resolve like Supabase's thenable builder.
    then(
      resolve: (value: { data: unknown[]; error: null }) => unknown,
      reject?: (reason: unknown) => unknown,
    ) {
      return Promise.resolve({
        data: executeRows(table, state, filters, mutation),
        error: null,
      }).then(resolve, reject);
    },
  };

  return createAwaitableQuery(query, () =>
    Promise.resolve({ data: executeRows(table, state, filters, mutation), error: null }),
  );
}

type MockState = {
  tasks: TaskRow[];
  sessions: SessionRow[];
  selects: Array<{ table: string; columns: string }>;
  updates: Array<{ table: string; payload: Record<string, unknown> }>;
  deletes: string[];
  inserts: Array<{ table: string; payload: unknown }>;
  operations: string[];
  rpcs: Array<{ fn: string; args: unknown }>;
  /** Test-only hook: simulate a concurrent write between read and update. */
  beforeSessionRead?: (() => void) | null;
  beforeTaskUpdate?: (() => void) | null;
};

function applyFilters<T extends Record<string, unknown>>(
  rows: T[],
  filters: Array<{ column: string; operator: "eq" | "is" | "not_is" | "in"; value: unknown }>,
) {
  return rows.filter((row) =>
    filters.every((filter) => {
      if (filter.operator === "eq") {
        return row[filter.column] === filter.value;
      }

      if (filter.operator === "in") {
        return Array.isArray(filter.value) && filter.value.includes(row[filter.column]);
      }

      if (filter.operator === "is") {
        return row[filter.column] === filter.value;
      }

      return row[filter.column] !== filter.value;
    }),
  );
}

function executeRows(
  table: string,
  state: MockState,
  filters: Array<{ column: string; operator: "eq" | "is" | "not_is" | "in"; value: unknown }>,
  mutation: Record<string, unknown> | null,
) {
  if (table === "tasks") {
    if (mutation) {
      state.beforeTaskUpdate?.();
      state.beforeTaskUpdate = null;
    }
    const rows = applyFilters(state.tasks as unknown as Array<Record<string, unknown>>, filters);
    if (mutation) {
      for (const row of rows) {
        Object.assign(row, mutation);
      }
    }
    return rows.map((row) => ({
      ...row,
      description: null,
      blocked_reason: row.status === "blocked" ? "Waiting on review" : null,
      priority: "medium",
      due_date: null,
      estimate_minutes: null,
      project_id: "project-1",
      goal_id: null,
      projects: { name: "Project" },
      goals: null,
    }));
  }

  if (table === "task_sessions") {
    state.beforeSessionRead?.();
    state.beforeSessionRead = null;
    return applyFilters(
      state.sessions as unknown as Array<Record<string, unknown>>,
      filters,
    );
  }

  if (table === "projects") {
    return [{ id: "project-1", name: "Project" }];
  }

  if (table === "goals" || table === "task_saved_views") {
    return [];
  }

  return [];
}

function createAwaitableQuery<T extends object, TResult>(
  query: T,
  execute: () => Promise<TResult>,
): T & PromiseLike<TResult> {
  const awaitable = Promise.resolve().then(() => execute());
  return Object.assign(awaitable, query) as T & PromiseLike<TResult>;
}

function createMockSupabase(
  tasks: TaskRow[],
  sessions: SessionRow[] = [],
  userId: string | null = "user-1",
) {
  const state: MockState = {
    tasks,
    sessions,
    selects: [],
    updates: [],
    deletes: [],
    inserts: [],
    operations: [],
    rpcs: [],
  };

  return {
    state,
    supabase: {
      auth: {
        getUser: async () => ({
          data: { user: userId ? { id: userId } : null },
          error: null,
        }),
      },
      rpc: async (fn: string, args: unknown) => {
        state.rpcs.push({ fn, args });
        return { data: null, error: null };
      },
      from: (table: string) => createQueryMock(table, state),
    },
  };
}

function task(id: string, status: string, archivedAt: string | null = null): TaskRow {
  return {
    id,
    owner_user_id: "user-1",
    title: `Task ${id}`,
    status,
    archived_at: archivedAt,
    archived_by: null,
    updated_at: "2026-04-24T12:00:00.000Z",
    focus_rank: 1,
  };
}

for (const status of ["todo", "in_progress", "blocked", "done"]) {
  test(`archives ${status} tasks without deleting rows`, async () => {
    const { supabase, state } = createMockSupabase([task("task-1", status)]);

    const result = await archiveTask("task-1", {
      supabase: supabase as never,
      updatedAtIso: "2026-04-25T12:00:00.000Z",
    });

    assert.equal(result.errorMessage, null);
    assert.equal(state.tasks.length, 1);
    assert.equal(state.tasks[0].archived_at, "2026-04-25T12:00:00.000Z");
    assert.equal(state.tasks[0].archived_by, "user-1");
    assert.equal(state.deletes.length, 0);
  });
}

test("unarchive clears archive metadata", async () => {
  const { supabase, state } = createMockSupabase([
    { ...task("task-1", "done", "2026-04-25T12:00:00.000Z"), archived_by: "user-1" },
  ]);

  const result = await unarchiveTask("task-1", {
    supabase: supabase as never,
    updatedAtIso: "2026-04-25T13:00:00.000Z",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(state.tasks[0].archived_at, null);
  assert.equal(state.tasks[0].archived_by, null);
});

test("cancel and archive writes the terminal status and archive in one update", async () => {
  const { supabase, state } = createMockSupabase([task("task-1", "in_progress")]);

  const result = await cancelAndArchiveTask("task-1", {
    supabase: supabase as never,
    updatedAtIso: "2026-04-25T13:00:00.000Z",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(state.tasks[0].status, "canceled");
  assert.equal(state.tasks[0].archived_at, "2026-04-25T13:00:00.000Z");
  assert.equal(state.tasks[0].archived_by, "user-1");
  assert.equal(state.tasks[0].focus_rank, null);
  assert.equal((state.tasks[0] as Record<string, unknown>).planned_for_date, null);
  assert.equal(state.rpcs.length, 1);
});

test("cancel and archive rejects an unauthenticated caller before reading or writing", async () => {
  const { supabase, state } = createMockSupabase(
    [task("task-1", "in_progress")],
    [],
    null,
  );

  const result = await cancelAndArchiveTask("task-1", {
    supabase: supabase as never,
    updatedAtIso: "2026-04-25T13:00:00.000Z",
  });

  assert.equal(result.errorMessage, "Task cancel request is invalid.");
  assert.equal(state.selects.length, 0);
  assert.equal(state.updates.length, 0);
  assert.equal(state.rpcs.length, 0);
});

test("cancel and archive cannot read or mutate another owner's task", async () => {
  const { supabase, state } = createMockSupabase([
    { ...task("task-1", "in_progress"), owner_user_id: "owner-2" },
  ]);

  const result = await cancelAndArchiveTask("task-1", {
    supabase: supabase as never,
    updatedAtIso: "2026-04-25T13:00:00.000Z",
  });

  assert.equal(result.errorMessage, "Task was not found or is no longer available.");
  assert.equal(state.tasks[0].status, "in_progress");
  assert.equal(state.tasks[0].archived_at, null);
  assert.equal(state.updates.length, 0);
  assert.equal(state.rpcs.length, 0);
});

test("cancel and archive refuses an already archived task without a duplicate delete", async () => {
  const { supabase, state } = createMockSupabase([
    task("task-1", "done", "2026-04-25T12:00:00.000Z"),
  ]);

  const result = await cancelAndArchiveTask("task-1", {
    supabase: supabase as never,
    updatedAtIso: "2026-04-25T13:00:00.000Z",
  });

  assert.equal(result.errorMessage, "Task is already archived.");
  assert.equal(state.tasks[0].status, "done");
  assert.equal(state.tasks[0].archived_at, "2026-04-25T12:00:00.000Z");
  assert.equal(state.updates.length, 0);
  assert.equal(state.rpcs.length, 0);
});

test("cancel and archive refuses completed tasks without changing them", async () => {
  const { supabase, state } = createMockSupabase([
    task("task-1", "done"),
  ]);

  const result = await cancelAndArchiveTask("task-1", {
    supabase: supabase as never,
    updatedAtIso: "2026-04-25T13:00:00.000Z",
  });

  assert.equal(result.errorMessage, "Completed tasks cannot be canceled.");
  assert.equal(state.tasks[0].status, "done");
  assert.equal(state.tasks[0].archived_at, null);
  assert.equal(state.updates.length, 0);
  assert.equal(state.rpcs.length, 0);
});

test("cancel and archive reports a conflict when completion wins the race", async () => {
  const { supabase, state } = createMockSupabase(
    [task("task-1", "todo")],
    [{ id: "session-1", task_id: "task-1", ended_at: null }],
  );
  state.beforeSessionRead = () => {
    state.tasks[0].status = "done";
    state.tasks[0].updated_at = "2026-04-25T13:05:00.000Z";
  };

  const result = await cancelAndArchiveTask("task-1", {
    supabase: supabase as never,
    updatedAtIso: "2026-04-25T13:00:00.000Z",
  });

  assert.equal(
    result.errorMessage,
    "This task changed since you opened it. Cancel was not applied. Reload and try again.",
  );
  assert.equal(state.tasks[0].status, "done");
  assert.equal(state.tasks[0].archived_at, null);
  assert.equal(state.rpcs.length, 0);
});

test("metadata edits preserve an existing canceled status and archive metadata", async () => {
  const { supabase, state } = createMockSupabase([
    task("task-1", "canceled", "2026-04-25T12:00:00.000Z"),
  ]);
  const validation = validateTaskInlineUpdateInput({
    taskId: "task-1",
    title: "Renamed canceled task",
    status: "canceled",
    priority: "medium",
    dueDate: "",
    estimateMinutes: "",
    blockedReason: "",
  });
  assert.equal(validation.errorMessage, null);
  if (!validation.data) return;

  const result = await updateTaskInline(validation.data, {
    supabase: supabase as never,
  });

  assert.equal(result.errorMessage, null);
  assert.equal(state.tasks[0].title, "Renamed canceled task");
  assert.equal(state.tasks[0].status, "canceled");
  assert.equal(state.tasks[0].archived_at, "2026-04-25T12:00:00.000Z");
});

test("ordinary writes cannot enter canceled from another status", async () => {
  const { supabase, state } = createMockSupabase([task("task-1", "todo")]);
  const validation = validateTaskInlineUpdateInput({
    taskId: "task-1",
    status: "canceled",
    priority: "medium",
    dueDate: "",
    estimateMinutes: "",
    blockedReason: "",
  });
  assert.equal(validation.errorMessage, null);
  if (!validation.data) return;

  const result = await updateTaskInline(validation.data, {
    supabase: supabase as never,
  });

  assert.equal(
    result.errorMessage,
    "Canceled status requires the cancel-and-archive operation.",
  );
  assert.equal(state.tasks[0].status, "todo");
  assert.equal(state.updates.length, 0);
  assert.equal(state.rpcs.length, 0);
});

test("restoring canceled work cannot overwrite concurrent completion", async () => {
  const { supabase, state } = createMockSupabase([
    task("task-1", "canceled", "2026-04-25T12:00:00.000Z"),
  ]);
  state.beforeTaskUpdate = () => {
    state.tasks[0].status = "done";
    state.tasks[0].updated_at = "2026-04-25T13:05:00.000Z";
  };

  const result = await unarchiveTask("task-1", {
    supabase: supabase as never,
    updatedAtIso: "2026-04-25T13:00:00.000Z",
  });

  assert.equal(
    result.errorMessage,
    "This task changed since you opened it. Restore was not applied. Reload and try again.",
  );
  assert.equal(state.tasks[0].status, "done");
  assert.equal(state.tasks[0].archived_at, "2026-04-25T12:00:00.000Z");
});

test("restoring a canceled task returns it to active work", async () => {
  const { supabase, state } = createMockSupabase([
    task("task-1", "canceled", "2026-04-25T12:00:00.000Z"),
  ]);

  const result = await unarchiveTask("task-1", {
    supabase: supabase as never,
    updatedAtIso: "2026-04-25T13:00:00.000Z",
  });

  assert.equal(result.errorMessage, null);
  assert.equal(state.tasks[0].archived_at, null);
  assert.equal(state.tasks[0].status, "todo");
});

test("task workspace archive views filter active archived and all tasks", async () => {
  const tasks = [
    task("active-task", "todo"),
    task("archived-task", "done", "2026-04-25T12:00:00.000Z"),
  ];
  const { supabase } = createMockSupabase(tasks);
  const baseFilters = {
    activeStatus: null,
    requestedProjectId: null,
    requestedGoalId: null,
    activeDueFilter: "all" as const,
    activeSort: "updated_desc" as const,
  };

  const active = await getTasksWorkspaceData({ ...baseFilters, activeView: "active" }, { supabase: supabase as never });
  const archived = await getTasksWorkspaceData({ ...baseFilters, activeView: "archived" }, { supabase: supabase as never });
  const all = await getTasksWorkspaceData({ ...baseFilters, activeView: "all" }, { supabase: supabase as never });

  assert.deepEqual(active.tasks.map((row) => row.id), ["active-task"]);
  assert.deepEqual(archived.tasks.map((row) => row.id), ["archived-task"]);
  assert.deepEqual(
    all.tasks.map((row) => row.id).sort((a, b) => a.localeCompare(b)),
    ["active-task", "archived-task"],
  );
});

test("archive blocks active timer but delete protection still uses delete-safe path", async () => {
  const { supabase, state } = createMockSupabase(
    [task("task-1", "in_progress")],
    [{ id: "session-1", task_id: "task-1", ended_at: null }],
  );

  const archiveResult = await archiveTask("task-1", { supabase: supabase as never });
  assert.equal(archiveResult.errorMessage, "Stop the active timer before archiving this task.");
  assert.equal(state.tasks[0].archived_at, null);
  assert.equal(state.deletes.length, 0);

  const deleteResult = await deleteTaskSafely("task-1", { supabase: supabase as never });
  assert.equal(deleteResult.errorMessage, "Stop the active timer on this task before deleting it.");
  assert.equal(state.deletes.length, 0);
});

test("delete enqueues calendar cleanup only after task delete succeeds", async () => {
  const { supabase, state } = createMockSupabase([
    {
      ...task("task-1", "todo"),
      owner_user_id: "user-1",
      calendar_event_id: "google-event-1",
    },
  ]);

  const result = await deleteTaskSafely("task-1", { supabase: supabase as never });

  assert.equal(result.errorMessage, null);
  assert.deepEqual(state.operations, ["delete:tasks"]);
  assert.equal(state.rpcs.length, 1);
  assert.equal(state.rpcs[0]?.fn, "calendar_sync_enqueue_job");
  const payload = state.rpcs[0]?.args as Record<string, unknown>;
  assert.equal(payload.p_owner_user_id, "user-1");
  assert.equal(payload.p_task_id, "task-1");
  assert.equal(payload.p_operation, "delete");
  assert.equal(typeof payload.p_now, "string");
});
