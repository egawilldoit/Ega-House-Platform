import assert from "node:assert/strict";
import test from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createApp, type ServerDependencies } from "../src/app";

const AUTH = { authorization: "Bearer good" };
const JSON_HEADERS = { ...AUTH, "content-type": "application/json" };
const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const TASK_ID = "33333333-3333-4333-8333-333333333333";
const NOW_ISO = "2026-08-10T12:00:00.000Z";

type Result = { data: unknown; error: { code?: string; message?: string } | null };

class FakeSupabase {
  private readonly queues = new Map<string, Result[]>();
  calls: Array<{ table: string; steps: Array<{ method: string; args: unknown[] }> }> = [];

  from(table: string) {
    return new Builder(table, this);
  }

  push(table: string, result: Result) {
    const queue = this.queues.get(table) ?? [];
    queue.push(result);
    this.queues.set(table, queue);
  }

  pop(table: string): Result {
    return this.queues.get(table)?.shift() ?? { data: null, error: null };
  }
}

class Builder {
  steps: Array<{ method: string; args: unknown[] }> = [];
  constructor(
    private readonly table: string,
    private readonly fake: FakeSupabase,
  ) {}

  select(...args: unknown[]) { this.steps.push({ method: "select", args }); return this; }
  eq(...args: unknown[]) { this.steps.push({ method: "eq", args }); return this; }
  neq(...args: unknown[]) { this.steps.push({ method: "neq", args }); return this; }
  is(...args: unknown[]) { this.steps.push({ method: "is", args }); return this; }
  lt(...args: unknown[]) { this.steps.push({ method: "lt", args }); return this; }
  gt(...args: unknown[]) { this.steps.push({ method: "gt", args }); return this; }
  gte(...args: unknown[]) { this.steps.push({ method: "gte", args }); return this; }
  lte(...args: unknown[]) { this.steps.push({ method: "lte", args }); return this; }
  or(...args: unknown[]) { this.steps.push({ method: "or", args }); return this; }
  order(...args: unknown[]) { this.steps.push({ method: "order", args }); return this; }
  range(...args: unknown[]) { this.steps.push({ method: "range", args }); return this; }
  not(...args: unknown[]) { this.steps.push({ method: "not", args }); return this; }
  limit(...args: unknown[]) { this.steps.push({ method: "limit", args }); return this; }
  maybeSingle(...args: unknown[]) { this.steps.push({ method: "maybeSingle", args }); return this; }
  single(...args: unknown[]) { this.steps.push({ method: "single", args }); return this; }
  insert(payload: unknown) {
    this.steps.push({ method: "insert", args: [payload] });
    return this;
  }
  update(payload: unknown) {
    this.steps.push({ method: "update", args: [payload] });
    return this;
  }

  then<A, B>(
    ok?: ((value: Result) => A | PromiseLike<A>) | null,
    fail?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    this.fake.calls.push({ table: this.table, steps: this.steps });
    return Promise.resolve(this.fake.pop(this.table)).then(ok, fail);
  }
}

function makeApp(fake: FakeSupabase, overrides: Partial<ServerDependencies> = {}) {
  return createApp({
    verifyToken: async (token) => (token === "good" ? "user-123" : null),
    createRequestClient: () => fake as unknown as SupabaseClient,
    now: () => new Date(NOW_ISO),
    ...overrides,
  });
}

function sessionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SESSION_ID,
    task_id: "task-1",
    started_at: "2026-08-10T11:00:00.000Z",
    ended_at: null,
    duration_seconds: null,
    tasks: { title: "Focus work" },
    ...overrides,
  };
}

function lastCall(fake: FakeSupabase, table: string) {
  return fake.calls.filter((call) => call.table === table).at(-1);
}

test("new timer session routes require verified auth on both mounted prefixes", async () => {
  const app = makeApp(new FakeSupabase());
  for (const [method, path] of [
    ["GET", "/api/timer/sessions?from=2026-08-10T00:00:00.000Z&to=2026-08-11T00:00:00.000Z"],
    ["GET", "/api/v1/timer/sessions?from=2026-08-10T00:00:00.000Z&to=2026-08-11T00:00:00.000Z"],
    ["POST", "/api/timer/sessions"],
    ["POST", "/api/v1/timer/sessions"],
  ] as const) {
    const response = await app.request(path, {
      method,
      ...(method === "POST"
        ? { headers: { "content-type": "application/json" }, body: "{}" }
        : {}),
    });
    assert.equal(response.status, 401, `${method} ${path}`);
    assert.equal((await response.json()).error.code, "UNAUTHENTICATED", `${method} ${path}`);
  }
});

test("GET /api/timer/sessions validates required strict ISO range before querying", async () => {
  for (const path of [
    "/api/timer/sessions",
    "/api/timer/sessions?from=2026-08-10T00:00:00.000Z",
    "/api/timer/sessions?to=2026-08-11T00:00:00.000Z",
    "/api/timer/sessions?from=2026-08-10T00:00:00&to=2026-08-11T00:00:00Z",
    "/api/timer/sessions?from=2026-08-10T00:00:00Z&to=2026-02-30T00:00:00Z",
    "/api/timer/sessions?from=2026-08-11T00:00:00Z&to=2026-08-11T00:00:00Z",
    "/api/timer/sessions?from=2026-08-11T00:00:00Z&to=2026-08-10T00:00:00Z",
    "/api/timer/sessions?from=2026-08-10T00:00:00Z&to=2026-09-10T00:00:01Z",
  ]) {
    const fake = new FakeSupabase();
    const response = await makeApp(fake).request(path, { headers: AUTH });
    assert.equal(response.status, 400, path);
    const body = await response.json();
    assert.equal(body.error.code, "VALIDATION", path);
    assert.equal(fake.calls.length, 0, path);
  }
});

test("GET /api/timer/sessions returns half-open overlapping sessions including running oldest first", async () => {
  const fake = new FakeSupabase();
  fake.push("task_sessions", {
    data: [
      {
        id: "running",
        task_id: "task-running",
        started_at: "2026-08-10T11:00:00.000Z",
        ended_at: null,
        duration_seconds: null,
        tasks: { title: "Running task", project_id: "p1", projects: { name: "Running project" } },
      },
      {
        id: "closed",
        task_id: "task-closed",
        started_at: "2026-08-10T09:00:00.000Z",
        ended_at: "2026-08-10T10:00:00.000Z",
        duration_seconds: 3600,
        tasks: { title: "Closed task", project_id: "p2", projects: { name: "Closed project" } },
      },
      {
        id: "edge",
        task_id: "task-edge",
        started_at: "2026-08-09T23:00:00.000Z",
        ended_at: "2026-08-10T00:00:00.000Z",
        duration_seconds: 3600,
        tasks: { title: "Ends at from", project_id: "p3", projects: { name: "Edge project" } },
      },
    ],
    error: null,
  });

  const response = await makeApp(fake).request(
    "/api/timer/sessions?from=2026-08-10T00:00:00.000Z&to=2026-08-11T00:00:00.000Z",
    { headers: AUTH },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    sessions: [
      {
        id: "closed",
        taskId: "task-closed",
        taskTitle: "Closed task",
        projectName: "Closed project",
        startedAt: "2026-08-10T09:00:00.000Z",
        endedAt: "2026-08-10T10:00:00.000Z",
      },
      {
        id: "running",
        taskId: "task-running",
        taskTitle: "Running task",
        projectName: "Running project",
        startedAt: "2026-08-10T11:00:00.000Z",
        endedAt: null,
      },
    ],
  });

  const call = fake.calls[0];
  assert.ok(call?.steps.some(
    (step) => step.method === "eq" && step.args[0] === "owner_user_id" && step.args[1] === "user-123",
  ));
  assert.ok(call?.steps.some(
    (step) => step.method === "lt" && step.args[0] === "started_at"
      && step.args[1] === "2026-08-11T00:00:00.000Z",
  ));
  assert.ok(call?.steps.some(
    (step) => step.method === "or"
      && step.args[0] === "ended_at.is.null,ended_at.gte.2026-08-10T00:00:00.000Z",
  ));
  assert.ok(!call?.steps.some((step) => step.method === "is" && step.args[0] === "ended_at"));
  assert.ok(call?.steps.some((step) => step.method === "limit" && step.args[0] === 500));
});

test("GET /api/v1/timer/sessions is reachable on the versioned prefix", async () => {
  const fake = new FakeSupabase();
  fake.push("task_sessions", { data: [], error: null });
  const response = await makeApp(fake).request(
    "/api/v1/timer/sessions?from=2026-08-10T00:00:00.000Z&to=2026-08-11T00:00:00.000Z",
    { headers: AUTH },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sessions: [] });
});

test("POST /api/timer/sessions rejects malformed input before any query", async () => {
  const cases = [
    "not json",
    JSON.stringify({}),
    JSON.stringify({ taskId: "not-a-uuid", startedAt: "2026-08-10T09:00:00Z", endedAt: "2026-08-10T10:00:00Z" }),
    JSON.stringify({ taskId: TASK_ID, startedAt: "2026-08-10T09:00:00Z" }),
    JSON.stringify({ taskId: TASK_ID, startedAt: 123, endedAt: "2026-08-10T10:00:00Z" }),
    JSON.stringify({ taskId: TASK_ID, startedAt: "2026-08-10T09:00:00", endedAt: "2026-08-10T10:00:00Z" }),
    JSON.stringify({ taskId: TASK_ID, startedAt: "2026-08-10T10:00:00Z", endedAt: "2026-08-10T09:00:00Z" }),
    JSON.stringify({ taskId: TASK_ID, startedAt: "2026-08-10T09:00:00Z", endedAt: "2026-08-10T12:01:01Z" }),
  ];
  for (const body of cases) {
    const fake = new FakeSupabase();
    const response = await makeApp(fake).request("/api/timer/sessions", {
      method: "POST",
      headers: JSON_HEADERS,
      body,
    });
    assert.equal(response.status, 400, body);
    assert.equal((await response.json()).error.code, "VALIDATION", body);
    assert.equal(fake.calls.length, 0, body);
  }
});

test("POST /api/timer/sessions maps overlap to 409 CONFLICT without writing", async () => {
  const fake = new FakeSupabase();
  fake.push("task_sessions", {
    data: [sessionRow({
      id: "existing",
      task_id: "task-existing",
      started_at: "2026-08-10T09:00:00.000Z",
      ended_at: "2026-08-10T10:30:00.000Z",
    })],
    error: null,
  });

  const response = await makeApp(fake).request("/api/timer/sessions", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      taskId: TASK_ID,
      startedAt: "2026-08-10T10:00:00.000Z",
      endedAt: "2026-08-10T11:00:00.000Z",
    }),
  });

  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.error.code, "CONFLICT");
  assert.match(body.error.message, /overlaps/);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0]?.table, "task_sessions");
  assert.ok(fake.calls[0]?.steps.some(
    (step) => step.method === "eq" && step.args[0] === "owner_user_id" && step.args[1] === "user-123",
  ));
  assert.ok(!fake.calls[0]?.steps.some((step) => step.method === "insert"));
});

test("POST /api/v1/timer/sessions logs a completed session and returns the session item", async () => {
  const fake = new FakeSupabase();
  fake.push("task_sessions", { data: [], error: null });
  fake.push("tasks", {
    data: { id: TASK_ID, title: "Logged task", status: "todo", archived_at: null },
    error: null,
  });
  fake.push("user_time_context", { data: { iana_timezone: "UTC" }, error: null });
  fake.push("task_sessions", {
    data: [{
      id: "session-logged",
      task_id: TASK_ID,
      started_at: "2026-08-10T09:00:00.000Z",
      ended_at: "2026-08-10T10:00:00.000Z",
      duration_seconds: 3600,
      tasks: { title: "Logged task" },
    }],
    error: null,
  });

  const response = await makeApp(fake).request("/api/v1/timer/sessions", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      taskId: TASK_ID,
      startedAt: "2026-08-10T09:00:00.000Z",
      endedAt: "2026-08-10T10:00:00.000Z",
    }),
  });

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    ok: true,
    session: {
      id: "session-logged",
      taskId: TASK_ID,
      taskTitle: "Logged task",
      projectName: null,
      startedAt: "2026-08-10T09:00:00.000Z",
      endedAt: "2026-08-10T10:00:00.000Z",
    },
  });

  const insert = lastCall(fake, "task_sessions")?.steps.find((step) => step.method === "insert");
  assert.ok(insert);
  const rows = insert.args[0] as Array<Record<string, unknown>>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.owner_user_id, "user-123");
  assert.equal(rows[0]?.task_id, TASK_ID);
  assert.equal(rows[0]?.started_at, "2026-08-10T09:00:00.000Z");
  assert.equal(rows[0]?.ended_at, "2026-08-10T10:00:00.000Z");
  assert.equal(rows[0]?.duration_seconds, 3600);
});

test("POST /api/timer/start accepts startedAt and forwards it into the inserted session", async () => {
  const fake = new FakeSupabase();
  fake.push("task_sessions", { data: [], error: null });
  fake.push("tasks", {
    data: { id: "task-1", title: "Focus work", status: "todo", archived_at: null },
    error: null,
  });
  fake.push("task_sessions", { data: [], error: null });
  fake.push("task_sessions", {
    data: sessionRow({
      started_at: "2026-08-10T10:00:00.000Z",
      tasks: { title: "Focus work" },
    }),
    error: null,
  });

  const response = await makeApp(fake).request("/api/timer/start", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ taskId: "task-1", startedAt: "2026-08-10T10:00:00+00:00" }),
  });

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    ok: true,
    activeSession: {
      sessionId: SESSION_ID,
      taskId: "task-1",
      startedAt: "2026-08-10T10:00:00.000Z",
      elapsedLabel: "2h 0m 0s",
      taskTitle: "Focus work",
    },
  });

  const insert = lastCall(fake, "task_sessions")?.steps.find((step) => step.method === "insert");
  assert.ok(insert);
  const payload = insert.args[0] as Record<string, unknown>;
  assert.equal(payload.owner_user_id, "user-123");
  assert.equal(payload.started_at, "2026-08-10T10:00:00.000Z");
});

test("POST /api/timer/start maps a backdated overlap to 409 CONFLICT without inserting", async () => {
  const fake = new FakeSupabase();
  fake.push("task_sessions", {
    data: [sessionRow({
      id: "existing",
      started_at: "2026-08-10T09:00:00.000Z",
      ended_at: "2026-08-10T10:30:00.000Z",
    })],
    error: null,
  });

  const response = await makeApp(fake).request("/api/timer/start", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ taskId: "task-1", startedAt: "2026-08-10T10:00:00.000Z" }),
  });

  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.error.code, "CONFLICT");
  assert.match(body.error.message, /overlaps/);
  assert.equal(fake.calls.length, 1);
  assert.ok(!fake.calls[0]?.steps.some((step) => step.method === "insert"));
});

test("timer start and switch reject non-string or backdated-switch startedAt before querying", async () => {
  for (const [path, body] of [
    ["/api/timer/start", { taskId: "task-1", startedAt: 123 }],
    ["/api/v1/timer/start", { taskId: "task-1", startedAt: { at: "2026-08-10T10:00:00Z" } }],
    ["/api/timer/switch", {
      taskId: "task-1",
      sessionId: SESSION_ID,
      startedAt: "2026-08-10T10:00:00Z",
    }],
    ["/api/v1/timer/switch", {
      taskId: "task-1",
      sessionId: SESSION_ID,
      startedAt: "not-a-timestamp",
    }],
  ] as const) {
    const fake = new FakeSupabase();
    const response = await makeApp(fake).request(path, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400, path);
    assert.equal((await response.json()).error.code, "VALIDATION", path);
    assert.equal(fake.calls.length, 0, path);
  }
});

test("POST /api/timer/stop passes explicit endedAt and persists the computed duration", async () => {
  const fake = new FakeSupabase();
  fake.push("task_sessions", { data: sessionRow(), error: null });
  fake.push("task_sessions", { data: [{ id: SESSION_ID }], error: null });

  const response = await makeApp(fake).request("/api/timer/stop", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ sessionId: SESSION_ID, endedAt: "2026-08-10T11:30:00+00:00" }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    sessionId: SESSION_ID,
    taskId: "task-1",
    outcome: "stopped",
  });

  const update = lastCall(fake, "task_sessions")?.steps.find((step) => step.method === "update");
  assert.ok(update);
  const payload = update.args[0] as Record<string, unknown>;
  assert.equal(payload.ended_at, "2026-08-10T11:30:00.000Z");
  assert.equal(payload.duration_seconds, 1800);
});

test("POST /api/timer/stop rejects malformed and invalid endedAt without writing", async () => {
  const nonStringFake = new FakeSupabase();
  const nonString = await makeApp(nonStringFake).request("/api/timer/stop", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ sessionId: SESSION_ID, endedAt: 123 }),
  });
  assert.equal(nonString.status, 400);
  assert.equal((await nonString.json()).error.code, "VALIDATION");
  assert.equal(nonStringFake.calls.length, 0);

  const invalidFake = new FakeSupabase();
  invalidFake.push("task_sessions", { data: sessionRow(), error: null });
  const invalid = await makeApp(invalidFake).request("/api/timer/stop", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ sessionId: SESSION_ID, endedAt: "not-a-timestamp" }),
  });
  assert.equal(invalid.status, 400);
  const invalidBody = await invalid.json();
  assert.equal(invalidBody.error.code, "VALIDATION");
  assert.match(invalidBody.error.message, /end time/i);
  assert.equal(invalidFake.calls.length, 1);
  assert.ok(!invalidFake.calls[0]?.steps.some((step) => step.method === "update"));
});

test("POST /api/timer/stop acknowledges an already-stopped session regardless of endedAt", async () => {
  const fake = new FakeSupabase();
  fake.push("task_sessions", {
    data: sessionRow({ ended_at: "2026-08-10T11:30:00.000Z", duration_seconds: 1800 }),
    error: null,
  });

  const response = await makeApp(fake).request("/api/timer/stop", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ sessionId: SESSION_ID, endedAt: "not-a-timestamp" }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    sessionId: SESSION_ID,
    taskId: "task-1",
    outcome: "already_stopped",
  });
  assert.equal(fake.calls.length, 1);
  assert.ok(!fake.calls[0]?.steps.some((step) => step.method === "update"));
});
