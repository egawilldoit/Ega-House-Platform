import { describe, expect, it, vi } from "vitest";

import { createMcpAuthInfo } from "./auth-info";
import { createFakeSupabaseClient, createMcpE2eStore } from "./mcp-e2e-mocks";
import { getPermissionsForProfile, type McpPermission, type McpPermissionProfile } from "./permissions";
import type { McpPrincipal } from "./principal";
import {
  listMcpGoals,
  listMcpProjects,
  listMcpTasks,
} from "./read-repository";
import { createMcpReadToolHandlers } from "./read-tool-handlers";
import { filterToolsByPermissions } from "./tool-discovery";
import { createMcpWriteToolHandlers } from "./write-tool-handlers";

const OWNER = "owner";
const NOW = () => new Date("2026-06-15T12:00:00.000Z");

function authWithPermissions(permissions: McpPermission[]) {
  const principal: McpPrincipal = {
    ownerUserId: OWNER,
    oauthClientId: "client",
    grantId: "grant",
    permissionProfile: "read_only",
    permissionsVersion: 1,
    permissions,
  };
  return createMcpAuthInfo("token", principal);
}

function auth(profile: McpPermissionProfile) {
  return authWithPermissions(getPermissionsForProfile(profile));
}

function setup(extra: { getWorkspaceHealth?: (client: unknown, ownerUserId: string) => Promise<unknown> } = {}) {
  const store = createMcpE2eStore();
  const client = createFakeSupabaseClient(store, "token");
  const createUserClient = vi.fn(() => client);
  const read = createMcpReadToolHandlers({
    createUserClient,
    listProjects: listMcpProjects,
    listGoals: listMcpGoals,
    listTasks: listMcpTasks,
    now: NOW,
    ...(extra.getWorkspaceHealth ? { getWorkspaceHealth: extra.getWorkspaceHealth as never } : {}),
  });
  const write = createMcpWriteToolHandlers({ createUserClient }, true);
  return { store, client, createUserClient, read, write };
}

const PROJECT_1 = "11111111-1111-4111-8111-111111111111";
const PROJECT_ARCHIVED = "22222222-2222-4222-8222-222222222222";
const GOAL_1 = "33333333-3333-4333-8333-333333333333";
const GOAL_ARCHIVED = "44444444-4444-4444-8444-444444444444";

function seedWorkspace(store: ReturnType<typeof createMcpE2eStore>) {
  store.seed("projects", { id: PROJECT_1, owner_user_id: OWNER, name: "Alpha Project", slug: "alpha", archived_at: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-01T00:00:00.000Z" });
  store.seed("projects", { id: PROJECT_ARCHIVED, owner_user_id: OWNER, name: "Alpha Archived", slug: "alpha-archived", archived_at: "2026-06-02T00:00:00.000Z", created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-01T00:00:00.000Z" });
  store.seed("goals", { id: GOAL_1, owner_user_id: OWNER, project_id: PROJECT_1, title: "Alpha Goal", archived_at: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-01T00:00:00.000Z" });
  store.seed("goals", { id: "goal-archived-project", owner_user_id: OWNER, project_id: PROJECT_ARCHIVED, title: "Alpha Hidden Goal", archived_at: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-01T00:00:00.000Z" });
  store.seed("tasks", { id: "task-1", owner_user_id: OWNER, project_id: PROJECT_1, goal_id: null, title: "Alpha Task", status: "todo", archived_at: null, planned_for_date: null, scheduled_start_at: null, due_date: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-03T00:00:00.000Z" });
  store.seed("tasks", { id: "task-archived-project", owner_user_id: OWNER, project_id: PROJECT_ARCHIVED, goal_id: null, title: "Alpha Hidden Task", status: "todo", archived_at: null, planned_for_date: null, scheduled_start_at: null, due_date: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-03T00:00:00.000Z" });
  store.seed("tasks", { id: "task-archived", owner_user_id: OWNER, project_id: PROJECT_1, goal_id: null, title: "Alpha Archived Task", status: "todo", archived_at: "2026-06-04T00:00:00.000Z", planned_for_date: null, scheduled_start_at: null, due_date: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-03T00:00:00.000Z" });
  store.seed("tasks", { id: "task-percent", owner_user_id: OWNER, project_id: PROJECT_1, goal_id: null, title: "100% done", status: "todo", archived_at: null, planned_for_date: null, scheduled_start_at: null, due_date: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-03T00:00:00.000Z" });
  store.seed("tasks", { id: "task-1000", owner_user_id: OWNER, project_id: PROJECT_1, goal_id: null, title: "1000 done", status: "todo", archived_at: null, planned_for_date: null, scheduled_start_at: null, due_date: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-03T00:00:00.000Z" });
  store.seed("tasks", { id: "task-underscore", owner_user_id: OWNER, project_id: PROJECT_1, goal_id: null, title: "a_b task", status: "todo", archived_at: null, planned_for_date: null, scheduled_start_at: null, due_date: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-03T00:00:00.000Z" });
  store.seed("tasks", { id: "task-acb", owner_user_id: OWNER, project_id: PROJECT_1, goal_id: null, title: "acb task", status: "todo", archived_at: null, planned_for_date: null, scheduled_start_at: null, due_date: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-03T00:00:00.000Z" });
  store.seed("idea_notes", { id: "note-1", owner_user_id: OWNER, project_id: PROJECT_1, title: "Alpha Note", status: "inbox", type: "idea", body: null, priority: null, tags: [], created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-03T00:00:00.000Z" });
  store.seed("idea_notes", { id: "note-unlinked", owner_user_id: OWNER, project_id: null, title: "Alpha Loose Note", status: "reviewing", type: "idea", body: null, priority: null, tags: [], created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-02T00:00:00.000Z" });
  store.seed("idea_notes", { id: "note-archived", owner_user_id: OWNER, project_id: PROJECT_1, title: "Alpha Archived Note", status: "archived", type: "idea", body: null, priority: null, tags: [], created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-04T00:00:00.000Z" });
  store.seed("idea_notes", { id: "note-converted", owner_user_id: OWNER, project_id: PROJECT_1, title: "Alpha Converted Note", status: "converted", type: "idea", body: null, priority: null, tags: [], created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-04T00:00:00.000Z" });
  store.seed("idea_notes", { id: "note-archived-project", owner_user_id: OWNER, project_id: PROJECT_ARCHIVED, title: "Alpha Hidden Note", status: "inbox", type: "idea", body: null, priority: null, tags: [], created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-04T00:00:00.000Z" });
}

describe("ega_search discovery", () => {
  it("is discoverable via tasks.read and never for personal_operations", () => {
    expect(filterToolsByPermissions(getPermissionsForProfile("read_only"), true)).toContain("ega_search");
    expect(filterToolsByPermissions(getPermissionsForProfile("personal_operations"), true)).not.toContain("ega_search");
    expect(filterToolsByPermissions(getPermissionsForProfile("read_only"), true)).toContain("ega_list_quick_notes");
    expect(filterToolsByPermissions(getPermissionsForProfile("read_only"), true)).toContain("ega_get_workspace_health");
    expect(filterToolsByPermissions(getPermissionsForProfile("read_only"), true)).not.toContain("ega_capture_quick_note");
    expect(filterToolsByPermissions(getPermissionsForProfile("task_manager"), true)).toContain("ega_capture_quick_note");
    expect(filterToolsByPermissions(getPermissionsForProfile("task_manager"), false)).not.toContain("ega_capture_quick_note");
  });
});

describe("ega_search behavior", () => {
  it("searches tasks, projects, goals and quick notes, excluding archived items and ancestry", async () => {
    const { store, read } = setup();
    seedWorkspace(store);
    const result = await read.search(auth("workspace_manager"), { query: "alpha", scope: "all", limitPerKind: 10 });
    const content = result.structuredContent as Record<string, unknown>;
    expect(content.ok).toBe(true);
    expect((content.tasks as Array<{ id: string }>).map((t) => t.id)).toEqual(["task-1"]);
    expect((content.projects as Array<{ id: string }>).map((p) => p.id)).toEqual([PROJECT_1]);
    expect((content.goals as Array<{ id: string }>).map((g) => g.id)).toEqual([GOAL_1]);
    expect((content.quickNotes as Array<{ id: string }>).map((n) => n.id)).toEqual(["note-1", "note-unlinked"]);
    expect(content.counts).toEqual({ tasks: 1, projects: 1, goals: 1, quickNotes: 2, total: 5 });
  });

  it("escapes ILIKE wildcards so % and _ are literal", async () => {
    const { store, read } = setup();
    seedWorkspace(store);
    const percent = await read.search(auth("read_only"), { query: "100%", scope: "tasks" });
    expect(((percent.structuredContent as Record<string, unknown>).tasks as Array<{ id: string }>).map((t) => t.id)).toEqual(["task-percent"]);
    const underscore = await read.search(auth("read_only"), { query: "a_b", scope: "tasks" });
    expect(((underscore.structuredContent as Record<string, unknown>).tasks as Array<{ id: string }>).map((t) => t.id)).toEqual(["task-underscore"]);
  });

  it("scopes scope:all to granted kinds only and denies a grant with no workspace read", async () => {
    const { store, read } = setup();
    seedWorkspace(store);
    const projectsOnly = await read.search(authWithPermissions(["projects.read"]), { query: "alpha", scope: "all" });
    const content = projectsOnly.structuredContent as Record<string, unknown>;
    expect(content.ok).toBe(true);
    expect(content.tasks).toEqual([]);
    expect(content.quickNotes).toEqual([]);
    expect(content.goals).toEqual([]);
    expect((content.projects as Array<{ id: string }>).map((p) => p.id)).toEqual([PROJECT_1]);

    const deniedScope = await read.search(authWithPermissions(["projects.read"]), { query: "alpha", scope: "tasks" });
    expect(deniedScope.structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });

    const deniedAll = await read.search(auth("personal_operations"), { query: "alpha", scope: "all" });
    expect(deniedAll.structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
  });

  it("requires the matching fine-grained read for single-kind scopes", async () => {
    const { store, read } = setup();
    seedWorkspace(store);
    const goals = await read.search(authWithPermissions(["goals.read"]), { query: "alpha", scope: "goals" });
    expect(((goals.structuredContent as Record<string, unknown>).goals as Array<{ id: string }>).map((g) => g.id)).toEqual([GOAL_1]);
    const quickDenied = await read.search(authWithPermissions(["goals.read"]), { query: "alpha", scope: "quick_notes" });
    expect(quickDenied.structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
  });
});

function taskIds(result: { structuredContent?: unknown }): string[] {
  const content = result.structuredContent as { tasks?: Array<{ id: string }> };
  return (content.tasks ?? []).map((t) => t.id).sort();
}

describe("ega_list_tasks backlog filters", () => {
  function seedTasks(store: ReturnType<typeof createMcpE2eStore>) {
    store.seed("projects", { id: PROJECT_1, owner_user_id: OWNER, name: "P", slug: "p", archived_at: null });
    store.seed("projects", { id: PROJECT_ARCHIVED, owner_user_id: OWNER, name: "PA", slug: "pa", archived_at: "2026-06-02T00:00:00.000Z" });
    store.seed("goals", { id: GOAL_1, owner_user_id: OWNER, project_id: PROJECT_1, title: "G", archived_at: null });
    store.seed("goals", { id: GOAL_ARCHIVED, owner_user_id: OWNER, project_id: PROJECT_1, title: "GA", archived_at: "2026-06-02T00:00:00.000Z" });
    const base = { owner_user_id: OWNER, project_id: PROJECT_1, goal_id: null, archived_at: null, planned_for_date: null, scheduled_start_at: null, due_date: null, created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-03T00:00:00.000Z" };
    store.seed("tasks", { ...base, id: "t-backlog", title: "Backlog alpha", status: "todo" });
    store.seed("tasks", { ...base, id: "t-planned", title: "Planned", status: "todo", planned_for_date: "2026-06-20" });
    store.seed("tasks", { ...base, id: "t-scheduled", title: "Scheduled", status: "todo", scheduled_start_at: "2026-06-20T09:00:00.000Z" });
    store.seed("tasks", { ...base, id: "t-done", title: "Done", status: "done" });
    store.seed("tasks", { ...base, id: "t-inprogress", title: "In progress", status: "in_progress" });
    store.seed("tasks", { ...base, id: "t-due", title: "Due soon", status: "todo", due_date: "2026-07-01" });
    store.seed("tasks", { ...base, id: "t-archived-project", project_id: PROJECT_ARCHIVED, title: "Hidden", status: "todo" });
    store.seed("tasks", { ...base, id: "t-archived-goal", goal_id: GOAL_ARCHIVED, title: "Hidden goal", status: "todo" });
    store.seed("tasks", { ...base, id: "t-archived", title: "Archived", status: "todo", archived_at: "2026-06-04T00:00:00.000Z" });
  }

  it("backlogOnly returns active unplanned unscheduled todo tasks outside archived ancestry", async () => {
    const { store, read } = setup();
    seedTasks(store);
    const result = await read.listTasks(auth("read_only"), { backlogOnly: true, limit: 100 });
    expect(taskIds(result)).toEqual(["t-backlog", "t-due"]);
  });

  it("backlogOnly honors an explicit status instead of forcing todo", async () => {
    const { store, read } = setup();
    seedTasks(store);
    const result = await read.listTasks(auth("read_only"), { backlogOnly: true, status: "in_progress", limit: 100 });
    expect(taskIds(result)).toEqual(["t-inprogress"]);
  });

  it("planned and hasDueDate filters select by null-ness", async () => {
    const { store, read } = setup();
    seedTasks(store);
    expect(taskIds(await read.listTasks(auth("read_only"), { planned: true }))).toEqual(["t-planned"]);
    expect(taskIds(await read.listTasks(auth("read_only"), { hasDueDate: true }))).toEqual(["t-due"]);
    const unplanned = taskIds(await read.listTasks(auth("read_only"), { planned: false, limit: 100 }));
    expect(unplanned).not.toContain("t-planned");
    expect(unplanned).toContain("t-backlog");
    const undated = taskIds(await read.listTasks(auth("read_only"), { hasDueDate: false, limit: 100 }));
    expect(undated).not.toContain("t-due");
    expect(undated).toContain("t-backlog");
  });

  it("query does a case-insensitive escaped title search", async () => {
    const { store, read } = setup();
    seedTasks(store);
    expect(taskIds(await read.listTasks(auth("read_only"), { query: "BACKLOG" }))).toEqual(["t-backlog"]);
    expect(taskIds(await read.listTasks(auth("read_only"), { query: "backlog%" }))).toEqual([]);
  });
});

function seedNotes(store: ReturnType<typeof createMcpE2eStore>) {
  store.seed("projects", { id: "project-1", owner_user_id: OWNER, name: "P", slug: "p", archived_at: null });
  store.seed("projects", { id: "project-2", owner_user_id: OWNER, name: "P2", slug: "p2", archived_at: null });
  const base = { owner_user_id: OWNER, type: "idea", body: null, priority: null, tags: [], created_at: "2026-06-01T00:00:00.000Z", updated_at: "2026-06-03T00:00:00.000Z" };
  store.seed("idea_notes", { ...base, id: "n-new", title: "Alpha note", status: "inbox", project_id: "project-1" });
  store.seed("idea_notes", { ...base, id: "n-reviewing", title: "Beta note", status: "reviewing", project_id: "project-2" });
  store.seed("idea_notes", { ...base, id: "n-archived", title: "Alpha old", status: "archived", project_id: "project-1" });
  store.seed("idea_notes", { ...base, id: "n-converted", title: "Alpha converted", status: "converted", project_id: "project-1" });
  store.seed("idea_notes", { ...base, id: "n-other", title: "Alpha other owner", status: "inbox", project_id: "project-1", owner_user_id: "someone-else" });
}

function quickNoteIds(result: { structuredContent?: unknown }): string[] {
  const content = result.structuredContent as { quickNotes?: Array<{ id: string }> };
  return (content.quickNotes ?? []).map((n) => n.id).sort();
}

describe("ega_list_quick_notes", () => {
  it("lists active saved notes by default and filters by status, query, and project", async () => {
    const { store, read } = setup();
    seedNotes(store);
    expect(quickNoteIds(await read.listQuickNotes(auth("read_only"), { limit: 100 }))).toEqual(["n-new", "n-reviewing"]);
    expect(quickNoteIds(await read.listQuickNotes(auth("read_only"), { status: "new" }))).toEqual(["n-new"]);
    expect(quickNoteIds(await read.listQuickNotes(auth("read_only"), { status: "archived" }))).toEqual(["n-archived"]);
    expect(quickNoteIds(await read.listQuickNotes(auth("read_only"), { status: "converted" }))).toEqual(["n-converted"]);
    expect(quickNoteIds(await read.listQuickNotes(auth("read_only"), { query: "alpha" }))).toEqual(["n-new"]);
    expect(quickNoteIds(await read.listQuickNotes(auth("read_only"), { projectId: "project-2" }))).toEqual(["n-reviewing"]);
  });

  it("requires tasks.read before any client use", async () => {
    const { read, createUserClient } = setup();
    const denied = await read.listQuickNotes(auth("personal_operations"), {});
    expect(denied.structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
    expect(createUserClient).not.toHaveBeenCalled();
  });
});

describe("ega_capture_quick_note", () => {
  const OPERATION = "99999999-9999-4999-8999-999999999999";

  it("creates an owner-scoped saved note and replays on the same operationId", async () => {
    const { store, write } = setup();
    store.seed("projects", { id: PROJECT_1, owner_user_id: OWNER, name: "P", slug: "p", archived_at: null });
    const input = { title: "Captured via MCP", body: "details", projectId: PROJECT_1, tags: ["alpha"], operationId: OPERATION };
    const first = await write.captureQuickNote(auth("task_manager"), input);
    expect(first.structuredContent).toMatchObject({ ok: true, quickNote: { title: "Captured via MCP", projectId: PROJECT_1 } });
    const firstId = (first.structuredContent as { quickNote: { id: string } }).quickNote.id;
    const rows = (store.tables.get("idea_notes") ?? []).filter((r) => r.owner_user_id === OWNER);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toBe("Captured via MCP");

    const replay = await write.captureQuickNote(auth("task_manager"), input);
    expect(replay.structuredContent).toMatchObject({ ok: true, quickNote: { id: firstId } });
    expect((store.tables.get("idea_notes") ?? []).filter((r) => r.owner_user_id === OWNER)).toHaveLength(1);
  });

  it("denies a read-only grant and creates nothing", async () => {
    const { store, write } = setup();
    const denied = await write.captureQuickNote(auth("read_only"), { title: "Nope", operationId: OPERATION });
    expect(denied.structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
    expect(store.tables.get("idea_notes") ?? []).toHaveLength(0);
  });
});

describe("ega_get_workspace_health", () => {
  it("returns friction radar signals for a fully-permitted grant", async () => {
    const health = vi.fn(async () => ({
      blocked: [{ id: "t", title: "Blocked" }],
      staleTasks: [],
      staleGoals: [],
    }));
    const { read } = setup({ getWorkspaceHealth: health });
    const result = await read.getWorkspaceHealth(auth("read_only"));
    expect(result.structuredContent).toMatchObject({ ok: true, blocked: [{ id: "t" }] });
    expect(health).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["personal_operations", auth("personal_operations")],
    ["tasks+goals without timer", authWithPermissions(["tasks.read", "goals.read"])],
    ["tasks+timer without goals", authWithPermissions(["tasks.read", "timer.read"])],
  ])("denies %s without tasks.read+goals.read+timer.read and never calls the reader", async (_label, principalAuth) => {
    const health = vi.fn(async () => ({}));
    const { read, createUserClient } = setup({ getWorkspaceHealth: health });
    const result = await read.getWorkspaceHealth(principalAuth);
    expect(result.structuredContent).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
    expect(health).not.toHaveBeenCalled();
    expect(createUserClient).not.toHaveBeenCalled();
  });

  it("composes real friction signals over the fake client without touching Money tables", async () => {
    const { store, read } = setup();
    store.seed("projects", { id: "project-1", owner_user_id: OWNER, name: "P", slug: "p", archived_at: null });
    store.seed("tasks", {
      id: "t-blocked", owner_user_id: OWNER, project_id: "project-1", goal_id: null, title: "Blocked task",
      status: "blocked", blocked_reason: "waiting", archived_at: null,
      created_at: "2026-05-01T00:00:00.000Z", updated_at: "2026-05-01T00:00:00.000Z",
    });
    store.seed("goals", {
      id: "g-stale", owner_user_id: OWNER, project_id: "project-1", title: "Stale goal", status: "active",
      created_at: "2026-05-01T00:00:00.000Z", updated_at: "2026-05-01T00:00:00.000Z",
    });
    const result = await read.getWorkspaceHealth(auth("workspace_manager"));
    const content = result.structuredContent as Record<string, unknown>;
    expect(content.ok).toBe(true);
    expect(JSON.stringify(content)).toContain("Blocked task");
    expect(JSON.stringify(content)).not.toContain("personal_expenses");
    expect(store.tables.get("personal_expenses") ?? []).toHaveLength(0);
    expect(store.tables.get("money_periods") ?? []).toHaveLength(0);
  });
});
