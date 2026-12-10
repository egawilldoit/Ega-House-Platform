import assert from "node:assert/strict";
import test from "node:test";

import type { DailyWorkBlock } from "@ega/domain";

import {
  applyTodayPlanChanges,
  createAuthenticatedActor,
  previewTodayPlanChanges,
  type AuthenticatedActor,
  type RepositoryResult,
  type TaskRecord,
  type TimeContextRepository,
  type TodayScheduleRepository,
  type TodaySourceTask,
  type TodayTaskRepository,
  type WorkBlockAssignment,
} from "../src/index";

function ok<T>(value: T): RepositoryResult<T> {
  return { ok: true, value };
}

const TODAY = "2026-08-10";
const actor = createAuthenticatedActor("user-preview");

class FakeTimeContext implements TimeContextRepository {
  async getTimezone(): Promise<RepositoryResult<string | null>> {
    return ok("Europe/Paris");
  }
  async setTimezone(_actor: AuthenticatedActor, timezone: string): Promise<RepositoryResult<string>> {
    return ok(timezone);
  }
}

function task(overrides: Partial<TodaySourceTask> & { id: string }): TodaySourceTask {
  return {
    title: `Task ${overrides.id}`,
    description: null,
    blockedReason: null,
    status: "todo",
    priority: "medium",
    dueDate: null,
    estimateMinutes: null,
    scheduledStartAt: null,
    scheduledEndAt: null,
    focusRank: null,
    plannedForDate: TODAY,
    updatedAt: "2026-08-10T08:00:00.000Z",
    completedAt: null,
    projectName: "Apollo",
    projectSlug: "apollo",
    goalTitle: null,
    ...overrides,
  };
}

const BLOCK_ID = "block-1";
const BREAK_ID = "block-break";

function block(overrides: Partial<DailyWorkBlock> & { id: string }): DailyWorkBlock {
  return {
    localDate: TODAY,
    routineBlockId: null,
    title: `Block ${overrides.id}`,
    kind: "core",
    startsAt: "2026-08-10T07:00:00.000Z",
    endsAt: "2026-08-10T09:00:00.000Z",
    budgetMinutes: 120,
    projectId: null,
    areaId: null,
    sortOrder: 0,
    status: "planned",
    updatedAt: "2026-08-10T06:00:00.000Z",
    ...overrides,
  } as DailyWorkBlock;
}

/** In-memory Today port + schedule reader + mutation recorders. */
function makeWorld(opts: {
  selected: TodaySourceTask[];
  pinned?: TodaySourceTask[];
  inProgress?: TodaySourceTask[];
  activeTimerTaskId?: string | null;
  blocks?: DailyWorkBlock[];
  assignments?: WorkBlockAssignment[];
}) {
  const mutations: string[] = [];
  const blocks = opts.blocks ?? [block({ id: BLOCK_ID })];
  const assignments = opts.assignments ?? [];
  const byId = (id: string) =>
    [...opts.selected, ...(opts.pinned ?? []), ...(opts.inProgress ?? [])].find((t) => t.id === id);

  const todayPort = {
    async listSelectedTasks() {
      return ok(opts.selected);
    },
    async listPinnedSuggestions() {
      return ok(opts.pinned ?? []);
    },
    async listInProgressSuggestions() {
      return ok(opts.inProgress ?? []);
    },
    async getTodayTimerSnapshot() {
      return ok({
        activeTimer: opts.activeTimerTaskId
          ? { sessionId: "session-1", taskId: opts.activeTimerTaskId }
          : null,
        trackedTodaySeconds: 0,
      });
    },
  };

  const scheduleRepository: TodayScheduleRepository = {
    async listRoutine() {
      return ok([]);
    },
    async saveRoutine() {
      throw new Error("not used");
    },
    async deleteRoutine() {
      throw new Error("not used");
    },
    async listBlocks() {
      return ok(blocks);
    },
    async materialize() {
      return ok(blocks);
    },
    async listAssignments() {
      return ok(assignments);
    },
    async setAssignment(_a: AuthenticatedActor, _d: string, taskId: string, blockId: string | null) {
      mutations.push(`assign:${taskId}:${blockId ?? "null"}`);
      return ok(undefined);
    },
    async transition() {
      return ok(undefined);
    },
    async insertMeeting() {
      throw new Error("not used");
    },
  } as unknown as TodayScheduleRepository;

  const record = (label: string) => async (_a: AuthenticatedActor, input: { taskId: string; plannedForDate?: string | null }) => {
    mutations.push(`${label}:${input.taskId}:${input.plannedForDate ?? "null"}`);
    const row = byId(input.taskId);
    const rec: TaskRecord = {
      id: input.taskId,
      title: row?.title ?? input.taskId,
      description: null,
      blockedReason: null,
      status: (row?.status as TaskRecord["status"]) ?? "todo",
      priority: "medium",
      projectId: "project-1",
      goalId: null,
      plannedForDate: input.plannedForDate ?? null,
      dueDate: null,
      estimateMinutes: row?.estimateMinutes ?? null,
      focusRank: null,
      archivedAt: null,
      updatedAt: "2026-08-10T10:00:00.000Z",
      completedAt: null,
      reminders: [],
      recurrence: null,
      scheduledStartAt: null,
      scheduledEndAt: null,
    } as TaskRecord;
    return ok(rec);
  };

  const todayTaskRepository: TodayTaskRepository = {
    setPlannedDate: record("planned") as TodayTaskRepository["setPlannedDate"],
    async setStatus() {
      throw new Error("not used");
    },
    async clearCompletedPlannedDate() {
      return ok(0);
    },
  };

  return {
    mutations,
    deps: { todayPort: todayPort as never, timeContextRepository: new FakeTimeContext() },
    applyDeps: {
      todayPort: todayPort as never,
      timeContextRepository: new FakeTimeContext(),
      todayTaskRepository,
      scheduleRepository,
    },
    scheduleDeps: scheduleRepository,
  };
}

test("preview reports stays, adds, removes and block moves with zero mutations", async () => {
  const stay = task({ id: "stay-1", title: "Stay", estimateMinutes: 30 });
  const removal = task({ id: "remove-1", title: "Remove me", estimateMinutes: 20 });
  const candidate = task({
    id: "add-1",
    title: "Add me",
    plannedForDate: null,
    estimateMinutes: 45,
    priority: "high",
  });
  const world = makeWorld({
    selected: [stay, removal],
    pinned: [candidate],
    assignments: [{ blockId: BLOCK_ID, task: stay }],
  });

  const result = await previewTodayPlanChanges(actor, { ...world.deps, scheduleRepository: world.scheduleDeps }, {
    date: TODAY,
    addTaskIds: ["add-1"],
    removeTaskIds: ["remove-1"],
    blockAssignments: [{ taskId: "stay-1", blockId: null }],
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.data.date, TODAY);
  assert.equal(result.data.timezone, "Europe/Paris");
  assert.deepEqual(result.data.stays.map((s) => s.taskId), ["stay-1"]);
  assert.equal(result.data.stays[0]?.blockId, BLOCK_ID);
  assert.deepEqual(
    result.data.moves.map((m) => `${m.action}:${m.taskId}`),
    ["remove:remove-1", "add:add-1", "unassign_block:stay-1"],
  );
  const blockMove = result.data.moves[2]!;
  assert.equal(blockMove.action, "unassign_block");
  if (blockMove.action === "unassign_block") {
    assert.equal(blockMove.fromBlockId, BLOCK_ID);
    assert.equal(blockMove.toBlockId, null);
  }
  assert.deepEqual(result.data.conflicts, []);
  assert.equal(result.data.summary.currentEstimateMinutes, 50);
  assert.equal(result.data.summary.projectedEstimateMinutes, 75);
  assert.equal(result.data.summary.availableBlockMinutes, 120);
  assert.match(result.data.planFingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(world.mutations, []);
});

test("preview derives suggested adds when no explicit mutations are given", async () => {
  const stay = task({ id: "stay-1" });
  const candidate = task({ id: "sug-1", plannedForDate: null, priority: "urgent", dueDate: TODAY });
  const world = makeWorld({ selected: [stay], pinned: [candidate] });

  const result = await previewTodayPlanChanges(actor, world.deps, { date: TODAY });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const adds = result.data.moves.filter((m) => m.action === "add");
  assert.equal(adds.length, 1);
  assert.equal(adds[0]?.taskId, "sug-1");
  assert.deepEqual(world.mutations, []);
});

test("preview flags every conflict kind", async () => {
  const timed = task({ id: "timed-1", title: "Timed", estimateMinutes: 10 });
  const overlapA = task({
    id: "ov-a",
    title: "A",
    estimateMinutes: 10,
    scheduledStartAt: "2026-08-10T08:00:00.000Z",
    scheduledEndAt: "2026-08-10T09:00:00.000Z",
  });
  const overlapB = task({
    id: "ov-b",
    title: "B",
    plannedForDate: null,
    estimateMinutes: 500,
    status: "in_progress",
    scheduledStartAt: "2026-08-10T08:30:00.000Z",
    scheduledEndAt: "2026-08-10T09:30:00.000Z",
  });
  const done = task({ id: "done-1", status: "done", completedAt: "2026-08-10T06:00:00.000Z", plannedForDate: null });
  const world = makeWorld({
    selected: [timed, overlapA],
    inProgress: [overlapB],
    pinned: [done],
    activeTimerTaskId: "timed-1",
    blocks: [block({ id: BLOCK_ID, budgetMinutes: 60 }), block({ id: BREAK_ID, kind: "break" })],
  });

  const result = await previewTodayPlanChanges(actor, { ...world.deps, scheduleRepository: world.scheduleDeps }, {
    date: TODAY,
    removeTaskIds: ["timed-1"],
    addTaskIds: ["ov-b", "done-1", "missing-1"],
    blockAssignments: [{ taskId: "ov-a", blockId: BREAK_ID }],
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const kinds = new Set(result.data.conflicts.map((c) => c.kind));
  for (const kind of ["active_timer", "ineligible_task", "block_unavailable", "schedule_overlap", "over_capacity"] as const) {
    assert.ok(kinds.has(kind), `expected conflict kind ${kind}, got ${[...kinds].join(",")}`);
  }
  assert.ok(result.data.conflicts.filter((c) => c.kind === "ineligible_task").length >= 2);
  assert.deepEqual(world.mutations, []);
});

test("preview fingerprint is deterministic and changes with the request", async () => {
  const world = makeWorld({ selected: [task({ id: "stay-1" })] });
  const deps = world.deps;
  const a = await previewTodayPlanChanges(actor, deps, { date: TODAY, useSuggestedProposal: false });
  const b = await previewTodayPlanChanges(actor, deps, { date: TODAY, useSuggestedProposal: false });
  assert.equal(a.ok && b.ok && a.data.planFingerprint === b.data.planFingerprint, true);
  const c = await previewTodayPlanChanges(actor, deps, {
    date: TODAY,
    removeTaskIds: ["stay-1"],
  });
  assert.equal(c.ok, true);
  if (a.ok && c.ok) assert.notEqual(a.data.planFingerprint, c.data.planFingerprint);
});

test("preview rejects invalid date and timezone", async () => {
  const world = makeWorld({ selected: [] });
  const badDate = await previewTodayPlanChanges(actor, world.deps, { date: "10/08/2026" });
  assert.equal(badDate.ok, false);
  const impossibleDate = await previewTodayPlanChanges(actor, world.deps, { date: "2026-02-30" });
  assert.equal(impossibleDate.ok, false);
  const badTz = await previewTodayPlanChanges(actor, world.deps, { date: TODAY, timezone: "Not/AZone" });
  assert.equal(badTz.ok, false);
});

test("preview resolves unpinned backlog todo tasks via taskLookup and flags archived ones", async () => {
  const world = makeWorld({ selected: [] });
  const backlogMap = new Map([
    ["backlog-todo", {
      id: "backlog-todo", title: "Unpinned todo", description: null, blockedReason: null,
      status: "todo" as const, priority: "medium" as const, dueDate: null, estimateMinutes: 30,
      projectId: "proj-1", goalId: null, plannedForDate: null, focusRank: null,
      archivedAt: null, updatedAt: "2026-08-10T08:00:00.000Z", reminders: [], recurrence: null,
    }],
    ["archived-task", {
      id: "archived-task", title: "Old archived", description: null, blockedReason: null,
      status: "todo" as const, priority: "low" as const, dueDate: null, estimateMinutes: 15,
      projectId: "proj-1", goalId: null, plannedForDate: null, focusRank: null,
      archivedAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z", reminders: [], recurrence: null,
    }],
  ]);
  const taskLookup = {
    getTask: async (_actor: AuthenticatedActor, id: string) => ok(backlogMap.get(id) ?? null),
  };

  const result = await previewTodayPlanChanges(actor, { ...world.deps, taskLookup }, {
    date: TODAY,
    addTaskIds: ["backlog-todo", "archived-task"],
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.data.moves.map((m) => [m.action, m.taskId]), [["add", "backlog-todo"]]);
  assert.equal(result.data.conflicts.some((c) => c.kind === "ineligible_task" && c.taskId === "archived-task"), true);
});

test("apply executes adds, removes and block moves", async () => {
  const stay = task({ id: "stay-1" });
  const removal = task({ id: "remove-1" });
  const candidate = task({ id: "add-1", plannedForDate: null });
  const world = makeWorld({
    selected: [stay, removal],
    pinned: [candidate],
    assignments: [{ blockId: BLOCK_ID, task: stay }],
  });

  const result = await applyTodayPlanChanges(actor, world.applyDeps, {
    date: TODAY,
    addTaskIds: ["add-1"],
    removeTaskIds: ["remove-1"],
    blockAssignments: [{ taskId: "stay-1", blockId: null }],
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.data.applied.addedTaskIds, ["add-1"]);
  assert.deepEqual(result.data.applied.removedTaskIds, ["remove-1"]);
  assert.deepEqual(result.data.applied.blockAssignments, [{ taskId: "stay-1", blockId: null }]);
  assert.deepEqual(result.data.skippedTaskIds, []);
  assert.equal(world.mutations.length, 3);
});

test("apply fails closed on stale fingerprint and on hard conflicts", async () => {
  const timed = task({ id: "timed-1" });
  const world = makeWorld({ selected: [timed], activeTimerTaskId: "timed-1" });

  const stale = await applyTodayPlanChanges(actor, world.applyDeps, {
    date: TODAY,
    removeTaskIds: ["timed-1"],
    expectedPlanFingerprint: "0".repeat(64),
  });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.match(stale.errorMessage, /changed since preview/);
  assert.deepEqual(world.mutations, []);

  const blocked = await applyTodayPlanChanges(actor, world.applyDeps, {
    date: TODAY,
    removeTaskIds: ["timed-1"],
  });
  assert.equal(blocked.ok, false);
  assert.deepEqual(world.mutations, []);
});
