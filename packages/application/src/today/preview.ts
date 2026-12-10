import { isIsoDate, isTaskCanceledStatus, isTaskCompletedStatus, isValidIANATimeZone } from "@ega/domain";

import type { AuthenticatedActor } from "../auth/actor";
import { buildOperatorProposal, OPERATOR_PROPOSAL_MAX_ESTIMATE_MINUTES } from "../operator/proposal";
import { buildOperatorSnapshot } from "../operator/snapshot";
import type { TaskRecord, TasksRepository } from "../tasks/ports";
import type { TodayTaskRepository } from "../tasks/mutations-ports";
import { applicationFailure, applicationSuccess, type ApplicationResult } from "../shared/result";
import { sha256Hex } from "../shared/hash";
import { resolveTimeContext, type TimeContextRepository } from "../shared/time-context";
import type { TodayPlanTask } from "./plan";
import type { TodayActiveTimer, TodayReadPort, TodaySourceTask } from "./ports";
import { getTodayPlan } from "./read-model";
import {
  assignTaskToBlock,
  type DailySchedule,
  type TodayScheduleReader,
  type TodayScheduleRepository,
} from "./schedule";
import { planTaskForToday, removeTaskFromToday } from "./service";

export type TodayPlanBlockAssignmentInput = Readonly<{
  taskId: string;
  blockId: string | null;
}>;

export type PreviewTodayPlanInput = Readonly<{
  date?: string;
  timezone?: string;
  addTaskIds?: readonly string[];
  removeTaskIds?: readonly string[];
  blockAssignments?: readonly TodayPlanBlockAssignmentInput[];
  useSuggestedProposal?: boolean;
  now?: Date;
}>;

export type TodayPlanStay = Readonly<{
  taskId: string;
  title: string;
  status: string;
  priority: string;
  estimateMinutes: number | null;
  blockId: string | null;
}>;

export type TodayPlanMove =
  | Readonly<{
      action: "add";
      taskId: string;
      title: string;
      status: string;
      priority: string;
      estimateMinutes: number | null;
      reason?: string;
    }>
  | Readonly<{
      action: "remove";
      taskId: string;
      title: string;
      status: string;
      priority: string;
      estimateMinutes: number | null;
    }>
  | Readonly<{
      action: "assign_block" | "unassign_block";
      taskId: string;
      title: string;
      fromBlockId: string | null;
      toBlockId: string | null;
      blockTitle: string | null;
    }>;

export type TodayPlanConflictKind =
  | "active_timer"
  | "ineligible_task"
  | "block_unavailable"
  | "schedule_overlap"
  | "over_capacity";

export type TodayPlanConflict = Readonly<{
  kind: TodayPlanConflictKind;
  message: string;
  taskId?: string;
  blockId?: string;
  conflictingTaskId?: string;
}>;

export type TodayPlanPreview = Readonly<{
  date: string;
  timezone: string;
  stays: TodayPlanStay[];
  moves: TodayPlanMove[];
  conflicts: TodayPlanConflict[];
  summary: Readonly<{
    staysCount: number;
    addsCount: number;
    removesCount: number;
    blockMovesCount: number;
    conflictCount: number;
    currentEstimateMinutes: number;
    projectedEstimateMinutes: number;
    availableBlockMinutes: number;
  }>;
  planFingerprint: string;
}>;

export type TodayPlanPreviewDeps = Readonly<{
  todayPort: TodayReadPort;
  timeContextRepository: TimeContextRepository;
  scheduleRepository?: TodayScheduleReader;
  taskLookup?: Pick<TasksRepository, "getTask">;
}>;

export type ApplyTodayPlanDeps = Readonly<{
  todayPort: TodayReadPort;
  timeContextRepository: TimeContextRepository;
  todayTaskRepository: TodayTaskRepository;
  scheduleRepository: TodayScheduleRepository;
  taskLookup?: Pick<TasksRepository, "getTask">;
}>;

export type ApplyTodayPlanInput = PreviewTodayPlanInput &
  Readonly<{ expectedPlanFingerprint?: string }>;

export type ApplyTodayPlanResult = Readonly<{
  date: string;
  applied: {
    addedTaskIds: string[];
    removedTaskIds: string[];
    blockAssignments: Array<{ taskId: string; blockId: string | null }>;
  };
  skippedTaskIds: string[];
}>;

const HARD_BLOCKING_KINDS: ReadonlySet<TodayPlanConflictKind> = new Set([
  "active_timer",
  "ineligible_task",
  "block_unavailable",
]);

type PoolEntry = Readonly<{
  id: string;
  title: string;
  status: string;
  priority: string;
  estimateMinutes: number | null;
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  plannedForDate: string | null;
  hasActiveTimer: boolean;
}>;

function normalizeIds(ids: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of ids ?? []) {
    const id = String(raw ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function isEligibleStatus(status: string): boolean {
  const normalized = String(status).trim().toLowerCase();
  if (isTaskCompletedStatus(normalized) || isTaskCanceledStatus(normalized)) return false;
  if (normalized === "blocked" || normalized === "archived") return false;
  return true;
}

function toPoolEntry(task: TodayPlanTask): PoolEntry {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    priority: task.priority,
    estimateMinutes: task.estimateMinutes,
    scheduledStartAt: task.scheduledStartAt,
    scheduledEndAt: task.scheduledEndAt,
    plannedForDate: task.plannedForDate,
    hasActiveTimer: task.hasActiveTimer,
  };
}

function toPoolEntryFromRow(row: TodaySourceTask, activeTimer: TodayActiveTimer | null): PoolEntry {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    priority: row.priority,
    estimateMinutes: row.estimateMinutes,
    scheduledStartAt: row.scheduledStartAt,
    scheduledEndAt: row.scheduledEndAt,
    plannedForDate: row.plannedForDate,
    hasActiveTimer: activeTimer?.taskId === row.id,
  };
}

function validWindow(entry: PoolEntry): { start: number; end: number } | null {
  if (!entry.scheduledStartAt || !entry.scheduledEndAt) return null;
  const start = Date.parse(entry.scheduledStartAt);
  const end = Date.parse(entry.scheduledEndAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return null;
  return { start, end };
}

export async function previewTodayPlanChanges(
  actor: AuthenticatedActor,
  deps: TodayPlanPreviewDeps,
  input: PreviewTodayPlanInput = {},
): Promise<ApplicationResult<TodayPlanPreview>> {
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) return applicationFailure("Current time is invalid.", "validation");

  const rawDate = typeof input.date === "string" ? input.date.trim() : "";
  if (rawDate && !isIsoDate(rawDate)) {
    return applicationFailure("Today date is invalid.", "validation");
  }
  const rawTimezone =
    typeof input.timezone === "string" ? input.timezone.trim() : "";
  if (rawTimezone && !isValidIANATimeZone(rawTimezone)) {
    return applicationFailure("Timezone is invalid.", "validation");
  }

  const timeContext = await resolveTimeContext(actor, deps.timeContextRepository, {
    requestedTimezone: rawTimezone || undefined,
    now,
  });
  if (!timeContext.ok) return applicationFailure(timeContext.errorMessage, timeContext.code);
  const timezone = timeContext.data.timezone;
  const date = rawDate || timeContext.data.localDate;
  if (!isIsoDate(date)) {
    return applicationFailure("Today date is invalid.", "validation");
  }

  const planResult = await getTodayPlan(actor, deps.todayPort, deps.timeContextRepository, {
    date,
    timezone,
    now,
    scheduleRepository: deps.scheduleRepository,
  });
  if (!planResult.ok) return applicationFailure(planResult.errorMessage, planResult.code);
  const plan = planResult.data;
  const dailySchedule: DailySchedule | null = plan.dailySchedule ?? null;

  const selectedTasks: TodayPlanTask[] = [
    ...plan.sections.planned,
    ...plan.sections.inProgress,
    ...plan.sections.blocked,
    ...plan.sections.completed,
  ];
  const selectedById = new Map<string, TodayPlanTask>(selectedTasks.map((t) => [t.id, t]));
  const assignmentByTask = new Map<string, string>();
  for (const assignment of dailySchedule?.assignments ?? []) {
    assignmentByTask.set(assignment.task.id, assignment.blockId);
  }
  const blockByRef = new Map<string, NonNullable<DailySchedule>["blocks"][number]>();
  for (const block of dailySchedule?.blocks ?? []) {
    blockByRef.set(block.id, block);
    if (block.routineBlockId) blockByRef.set(block.routineBlockId, block);
  }

  // Candidate pool: selected + suggestions from the plan, plus raw suggestion
  // rows (the plan only surfaces a bounded suggestion slice).
  const pool = new Map<string, PoolEntry>();
  for (const task of selectedTasks) pool.set(task.id, toPoolEntry(task));
  for (const task of [...plan.suggestions.pinned, ...plan.suggestions.inProgress]) {
    if (!pool.has(task.id)) pool.set(task.id, toPoolEntry(task));
  }
  const [pinnedRows, inProgressRows] = await Promise.all([
    deps.todayPort.listPinnedSuggestions(actor, { limit: 80 }),
    deps.todayPort.listInProgressSuggestions(actor, { limit: 80 }),
  ]);
  for (const rows of [pinnedRows.ok ? pinnedRows.value : [], inProgressRows.ok ? inProgressRows.value : []]) {
    for (const row of rows) {
      if (!pool.has(row.id)) pool.set(row.id, toPoolEntryFromRow(row, plan.activeTimer));
    }
  }

  const hasExplicitMutations =
    (input.addTaskIds?.length ?? 0) > 0 ||
    (input.removeTaskIds?.length ?? 0) > 0 ||
    (input.blockAssignments?.length ?? 0) > 0;

  let requestedAddIds = normalizeIds(input.addTaskIds);
  const addReasons = new Map<string, string>();
  if (input.useSuggestedProposal || !hasExplicitMutations) {
    const snapshot = buildOperatorSnapshot({ plan, timezone });
    const proposal = buildOperatorProposal({ snapshot, timezone, now });
    const reasonsById = new Map(proposal.tasks.map((t) => [t.id, t.reasons.join("; ")]));
    const derived = proposal.candidateIds.filter((id) => !selectedById.has(id));
    if (input.useSuggestedProposal) {
      requestedAddIds = [...new Set([...requestedAddIds, ...derived])];
    } else if (!normalizeIds(input.addTaskIds).length && !(input.removeTaskIds?.length) && !(input.blockAssignments?.length)) {
      requestedAddIds = derived;
    }
    for (const [id, reason] of reasonsById) addReasons.set(id, reason);
  }

  const requestedRemoveIds = normalizeIds(input.removeTaskIds);
  const removeSet = new Set(requestedRemoveIds);
  // A task cannot be both added and removed; removal wins.
  requestedAddIds = requestedAddIds.filter((id) => !removeSet.has(id));

  const blockAssignmentsInput = (input.blockAssignments ?? [])
    .map((entry) => ({
      taskId: String(entry.taskId ?? "").trim(),
      blockId: entry.blockId === null || entry.blockId === undefined ? null : String(entry.blockId).trim() || null,
    }))
    .filter((entry) => entry.taskId);

  // Look up any explicitly referenced backlog/unpinned tasks not present in
  // the Today/suggestion pool so normal todo tasks can be previewed & added.
  if (deps.taskLookup) {
    const missingIds = [...new Set([
      ...requestedAddIds,
      ...blockAssignmentsInput.map((entry) => entry.taskId),
    ])].filter((id) => !pool.has(id));
    if (missingIds.length > 0) {
      const lookups = await Promise.all(
        missingIds.map((id) => deps.taskLookup!.getTask(actor, id)),
      );
      for (const lookup of lookups) {
        if (!lookup.ok || !lookup.value) continue;
        const found = lookup.value;
        pool.set(found.id, {
          id: found.id,
          title: found.title,
          status: found.archivedAt ? "archived" : found.status,
          priority: found.priority,
          estimateMinutes: found.estimateMinutes,
          scheduledStartAt: found.scheduledStartAt ?? null,
          scheduledEndAt: found.scheduledEndAt ?? null,
          plannedForDate: found.plannedForDate,
          hasActiveTimer: plan.activeTimer?.taskId === found.id,
        });
      }
    }
  }

  const conflicts: TodayPlanConflict[] = [];
  const moves: TodayPlanMove[] = [];

  // Removals
  for (const taskId of requestedRemoveIds) {
    const task = selectedById.get(taskId);
    if (!task) {
      conflicts.push({
        kind: "ineligible_task",
        message: `Task ${taskId} is not on the Today plan for ${date}.`,
        taskId,
      });
      continue;
    }
    moves.push({
      action: "remove",
      taskId,
      title: task.title,
      status: task.status,
      priority: task.priority,
      estimateMinutes: task.estimateMinutes,
    });
    if (task.hasActiveTimer || plan.activeTimer?.taskId === taskId) {
      conflicts.push({
        kind: "active_timer",
        message: `Task "${task.title}" has an active timer and cannot be removed from Today. Stop the timer first.`,
        taskId,
      });
    }
  }

  // Additions
  const addedEntries: PoolEntry[] = [];
  for (const taskId of requestedAddIds) {
    if (selectedById.has(taskId)) {
      // Already on Today — not a move, not a conflict.
      continue;
    }
    const entry = pool.get(taskId);
    if (!entry || !isEligibleStatus(entry.status)) {
      conflicts.push({
        kind: "ineligible_task",
        message: entry
          ? `Task "${entry.title}" cannot be added to Today in its current status (${entry.status}).`
          : `Task ${taskId} was not found for this owner and cannot be added to Today.`,
        taskId,
      });
      continue;
    }
    moves.push({
      action: "add",
      taskId,
      title: entry.title,
      status: entry.status,
      priority: entry.priority,
      estimateMinutes: entry.estimateMinutes,
      ...(addReasons.get(taskId) ? { reason: addReasons.get(taskId) } : {}),
    });
    addedEntries.push(entry);
  }

  // Block moves
  for (const assignment of blockAssignmentsInput) {
    const { taskId, blockId: toBlockId } = assignment;
    if (removeSet.has(taskId)) continue;
    const entry = pool.get(taskId);
    if (!entry) {
      conflicts.push({
        kind: "ineligible_task",
        message: `Task ${taskId} was not found for this owner and cannot be assigned to a work block.`,
        taskId,
      });
      continue;
    }
    const fromBlockId = assignmentByTask.get(taskId) ?? null;
    if (toBlockId !== null) {
      const block = blockByRef.get(toBlockId);
      if (!block || block.kind === "break" || block.status === "completed" || block.status === "skipped") {
        conflicts.push({
          kind: "block_unavailable",
          message: block
            ? `Work block "${block.title}" is not available for assignment.`
            : `Work block ${toBlockId} was not found for ${date}.`,
          taskId,
          blockId: toBlockId,
        });
        continue;
      }
    }
    if (fromBlockId === toBlockId) continue;
    const targetBlock = toBlockId ? blockByRef.get(toBlockId) : undefined;
    moves.push({
      action: toBlockId ? "assign_block" : "unassign_block",
      taskId,
      title: entry.title,
      fromBlockId,
      toBlockId,
      blockTitle: targetBlock?.title ?? null,
    });
  }

  // Resulting plan for overlap / capacity checks
  const resultingEntries: PoolEntry[] = [
    ...selectedTasks.filter((t) => !removeSet.has(t.id)).map(toPoolEntry),
    ...addedEntries,
  ];
  for (let i = 0; i < resultingEntries.length; i += 1) {
    const left = resultingEntries[i]!;
    const leftWindow = validWindow(left);
    if (!leftWindow) continue;
    for (let j = i + 1; j < resultingEntries.length; j += 1) {
      const right = resultingEntries[j]!;
      const rightWindow = validWindow(right);
      if (!rightWindow) continue;
      if (leftWindow.start < rightWindow.end && rightWindow.start < leftWindow.end) {
        conflicts.push({
          kind: "schedule_overlap",
          message: `Tasks "${left.title}" and "${right.title}" have overlapping scheduled times on Today.`,
          taskId: left.id,
          conflictingTaskId: right.id,
        });
      }
    }
  }

  const openBlocks = (dailySchedule?.blocks ?? []).filter(
    (block) => block.kind !== "break" && block.status !== "completed" && block.status !== "skipped" && block.kind !== "meeting",
  );
  const availableBlockMinutes = openBlocks.length
    ? openBlocks.reduce((sum, block) => sum + (block.budgetMinutes ?? 0), 0)
    : OPERATOR_PROPOSAL_MAX_ESTIMATE_MINUTES;
  const currentEstimateMinutes = plan.summary.totalEstimateMinutes;
  const projectedEstimateMinutes = resultingEntries.reduce(
    (sum, entry) => sum + (entry.estimateMinutes ?? 0),
    0,
  );
  if (projectedEstimateMinutes > availableBlockMinutes) {
    conflicts.push({
      kind: "over_capacity",
      message: `Projected Today estimates (${projectedEstimateMinutes} min) exceed the available work-block budget (${availableBlockMinutes} min).`,
    });
  }

  const stays: TodayPlanStay[] = selectedTasks
    .filter((task) => !removeSet.has(task.id))
    .map((task) => ({
      taskId: task.id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      estimateMinutes: task.estimateMinutes,
      blockId: assignmentByTask.get(task.id) ?? null,
    }));

  const normalizedChanges = {
    addTaskIds: [...requestedAddIds].sort(),
    removeTaskIds: [...requestedRemoveIds].sort(),
    blockAssignments: blockAssignmentsInput
      .map((entry) => ({ blockId: entry.blockId, taskId: entry.taskId }))
      .sort((a, b) => a.taskId.localeCompare(b.taskId)),
  };
  const fingerprintInput = JSON.stringify({
    date,
    timezone,
    tasks: selectedTasks
      .map((task) => ({
        blockId: assignmentByTask.get(task.id) ?? null,
        estimateMinutes: task.estimateMinutes,
        id: task.id,
        plannedForDate: task.plannedForDate,
        priority: task.priority,
        scheduledEndAt: task.scheduledEndAt,
        scheduledStartAt: task.scheduledStartAt,
        status: task.status,
        updatedAt: task.updatedAt,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    blocks: (dailySchedule?.blocks ?? [])
      .map((block) => ({
        budgetMinutes: block.budgetMinutes,
        endsAt: block.endsAt,
        id: block.id,
        kind: block.kind,
        startsAt: block.startsAt,
        status: block.status,
        title: block.title,
        updatedAt: block.updatedAt,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    changes: normalizedChanges,
  });
  const planFingerprint = sha256Hex(fingerprintInput);

  return applicationSuccess({
    date,
    timezone,
    stays,
    moves,
    conflicts,
    summary: {
      staysCount: stays.length,
      addsCount: moves.filter((m) => m.action === "add").length,
      removesCount: moves.filter((m) => m.action === "remove").length,
      blockMovesCount: moves.filter((m) => m.action === "assign_block" || m.action === "unassign_block").length,
      conflictCount: conflicts.length,
      currentEstimateMinutes,
      projectedEstimateMinutes,
      availableBlockMinutes,
    },
    planFingerprint,
  });
}

export async function applyTodayPlanChanges(
  actor: AuthenticatedActor,
  deps: ApplyTodayPlanDeps,
  input: ApplyTodayPlanInput,
): Promise<ApplicationResult<ApplyTodayPlanResult>> {
  const previewResult = await previewTodayPlanChanges(actor, deps, input);
  if (!previewResult.ok) return applicationFailure(previewResult.errorMessage, previewResult.code);
  const preview = previewResult.data;

  const expected = typeof input.expectedPlanFingerprint === "string" ? input.expectedPlanFingerprint.trim() : "";
  if (expected && expected !== preview.planFingerprint) {
    return applicationFailure(
      "Today plan changed since preview; preview again before applying.",
      "conflict",
    );
  }

  const hardConflict = preview.conflicts.find((conflict) => HARD_BLOCKING_KINDS.has(conflict.kind));
  if (hardConflict) {
    return applicationFailure(hardConflict.message, "conflict");
  }

  const addedTaskIds: string[] = [];
  const removedTaskIds: string[] = [];
  const appliedBlockAssignments: Array<{ taskId: string; blockId: string | null }> = [];
  const skippedTaskIds: string[] = [];

  for (const move of preview.moves) {
    if (move.action === "add") {
      const result: ApplicationResult<TaskRecord> = await planTaskForToday(actor, deps.todayTaskRepository, {
        taskId: move.taskId,
        date: preview.date,
      });
      if (result.ok) addedTaskIds.push(move.taskId);
      else skippedTaskIds.push(move.taskId);
    } else if (move.action === "remove") {
      const result = await removeTaskFromToday(actor, deps.todayTaskRepository, { taskId: move.taskId });
      if (result.ok) removedTaskIds.push(move.taskId);
      else skippedTaskIds.push(move.taskId);
    } else {
      const result = await assignTaskToBlock(actor, deps.scheduleRepository, {
        date: preview.date,
        timezone: preview.timezone,
        taskId: move.taskId,
        blockId: move.toBlockId,
      });
      if (result.ok) appliedBlockAssignments.push({ taskId: move.taskId, blockId: move.toBlockId });
      else if (!skippedTaskIds.includes(move.taskId)) skippedTaskIds.push(move.taskId);
    }
  }

  return applicationSuccess({
    date: preview.date,
    applied: {
      addedTaskIds,
      removedTaskIds,
      blockAssignments: appliedBlockAssignments,
    },
    skippedTaskIds,
  });
}
