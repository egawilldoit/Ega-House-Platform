import {
  canTransitionWorkBlock,
  getLocalDayWindow,
  projectRoutineBlocks,
  validateRoutineBlock,
  zonedWallTimeToUtcIso,
  type DailyWorkBlock,
  type RoutineBlock,
  type RoutineFields,
  type WorkBlockFields,
  type WorkBlockStatus,
} from "@ega/domain";

import type { AuthenticatedActor } from "../auth/actor";
import { applicationFailure, applicationSuccess, type ApplicationResult, type RepositoryResult } from "../shared/result";
import type { TodaySourceTask } from "./ports";

export type ScheduleDate = { date: string; timezone: string };
export type WorkBlockAssignment = { blockId: string; task: TodaySourceTask };
export type DailySchedule = { blocks: DailyWorkBlock[]; assignments: WorkBlockAssignment[]; projected: boolean };

export interface TodayScheduleRepository {
  listRoutine(actor: AuthenticatedActor): Promise<RepositoryResult<RoutineBlock[]>>;
  saveRoutine(actor: AuthenticatedActor, id: string | null, fields: RoutineFields): Promise<RepositoryResult<RoutineBlock>>;
  deleteRoutine(actor: AuthenticatedActor, id: string): Promise<RepositoryResult<void>>;
  listBlocks(actor: AuthenticatedActor, date: string): Promise<RepositoryResult<DailyWorkBlock[]>>;
  materialize(actor: AuthenticatedActor, date: string, blocks: WorkBlockFields[]): Promise<RepositoryResult<DailyWorkBlock[]>>;
  listAssignments(actor: AuthenticatedActor, date: string): Promise<RepositoryResult<WorkBlockAssignment[]>>;
  setAssignment(actor: AuthenticatedActor, date: string, taskId: string, blockId: string | null, expectedBlockId?: string): Promise<RepositoryResult<void>>;
  transition(actor: AuthenticatedActor, block: DailyWorkBlock, status: WorkBlockStatus): Promise<RepositoryResult<void>>;
  insertMeeting(actor: AuthenticatedActor, block: WorkBlockFields): Promise<RepositoryResult<DailyWorkBlock>>;
}

export type TodayScheduleReader = Pick<TodayScheduleRepository, "listRoutine" | "listBlocks" | "listAssignments">;

export async function getDailySchedule(
  actor: AuthenticatedActor, repository: TodayScheduleReader, input: ScheduleDate,
): Promise<ApplicationResult<DailySchedule>> {
  const stored = await repository.listBlocks(actor, input.date);
  if (!stored.ok) return applicationFailure("Unable to load today's schedule.", stored.error.code);
  if (stored.value.length) {
    const assignments = await repository.listAssignments(actor, input.date);
    if (!assignments.ok) return applicationFailure("Unable to load today's assignments.", assignments.error.code);
    return applicationSuccess({ blocks: stored.value, assignments: assignments.value, projected: false });
  }
  const routine = await repository.listRoutine(actor);
  if (!routine.ok) return applicationFailure("Unable to load the weekly routine.", routine.error.code);
  return applicationSuccess({
    blocks: projectRoutineBlocks(routine.value, input.date, input.timezone),
    assignments: [],
    projected: true,
  });
}

export async function saveWeeklyRoutineBlock(
  actor: AuthenticatedActor, repository: TodayScheduleRepository, id: string | null, input: RoutineFields,
) {
  const fieldErrors = validateRoutineBlock(input);
  if (Object.keys(fieldErrors).length) return { ok: false as const, fieldErrors, errorMessage: "Check the block fields." };
  const stored = await repository.saveRoutine(actor, id, { ...input, title: input.title.trim() });
  return stored.ok ? applicationSuccess(stored.value) : applicationFailure("Unable to save the routine block.", stored.error.code);
}

async function ensureSchedule(actor: AuthenticatedActor, repository: TodayScheduleRepository, input: ScheduleDate) {
  const stored = await repository.listBlocks(actor, input.date);
  if (!stored.ok || stored.value.length) return stored;
  const routine = await repository.listRoutine(actor);
  if (!routine.ok) return routine;
  return repository.materialize(actor, input.date, projectRoutineBlocks(routine.value, input.date, input.timezone));
}

export async function resolveTimerWorkBlock(
  actor: AuthenticatedActor, repository: TodayScheduleRepository,
  input: ScheduleDate & { blockId: string },
): Promise<ApplicationResult<DailyWorkBlock>> {
  const blocks = await ensureSchedule(actor, repository, input);
  if (!blocks.ok) return applicationFailure("Unable to prepare today's schedule.", blocks.error.code);
  const block = blocks.value.find((item) => item.id === input.blockId || item.routineBlockId === input.blockId);
  if (!block || block.kind === "break" || (block.status !== "planned" && block.status !== "active")) {
    return applicationFailure("Select an open work block on the timer start date.", "validation");
  }
  return applicationSuccess(block);
}

export async function assignTaskToBlock(
  actor: AuthenticatedActor, repository: TodayScheduleRepository,
  input: ScheduleDate & { taskId: string; blockId: string | null; expectedBlockId?: string },
) {
  const blocks = await ensureSchedule(actor, repository, input);
  if (!blocks.ok) return applicationFailure("Unable to prepare today's schedule.", blocks.error.code);
  const block = blocks.value.find((item) => item.id === input.blockId || item.routineBlockId === input.blockId);
  if (input.blockId && (!block || block.kind === "break" || block.status === "completed" || block.status === "skipped")) {
    return applicationFailure("Select an open work block.", "validation");
  }
  const expectedBlock = input.expectedBlockId
    ? blocks.value.find((item) => item.id === input.expectedBlockId || item.routineBlockId === input.expectedBlockId)
    : undefined;
  if (input.expectedBlockId && !expectedBlock) return applicationFailure("Work block not found.", "notFound");
  const result = await repository.setAssignment(
    actor, input.date, input.taskId, input.blockId ? block?.id ?? null : null, expectedBlock?.id,
  );
  return result.ok ? applicationSuccess(undefined) : applicationFailure("Unable to update the task's session.", result.error.code);
}

export async function changeWorkBlockStatus(
  actor: AuthenticatedActor, repository: TodayScheduleRepository,
  input: ScheduleDate & { blockId: string; status: WorkBlockStatus },
) {
  const blocks = await ensureSchedule(actor, repository, input);
  if (!blocks.ok) return applicationFailure("Unable to prepare today's schedule.", blocks.error.code);
  const block = blocks.value.find((item) => item.id === input.blockId || item.routineBlockId === input.blockId);
  if (!block) return applicationFailure("Work block not found.", "notFound");
  if (block.status === input.status) return applicationSuccess(undefined);
  if (!canTransitionWorkBlock(block.status, input.status)) {
    return applicationFailure("This work block has already ended.", "conflict");
  }
  const result = await repository.transition(actor, block, input.status);
  return result.ok ? applicationSuccess(undefined) : applicationFailure("Unable to update the work block.", result.error.code);
}

export async function addTodayMeeting(
  actor: AuthenticatedActor, repository: TodayScheduleRepository,
  input: ScheduleDate & { title: string; startLocalTime: string; endLocalTime: string },
) {
  const title = input.title.trim();
  if (!title) return applicationFailure("Enter a meeting title.", "validation");
  const { timezone } = getLocalDayWindow(input.timezone, input.date);
  let startsAt: string;
  let endsAt: string;
  try {
    startsAt = zonedWallTimeToUtcIso({ date: input.date, time: input.startLocalTime, timezone });
    endsAt = zonedWallTimeToUtcIso({ date: input.date, time: input.endLocalTime, timezone });
  } catch {
    return applicationFailure("Enter valid local start and end times.", "validation");
  }
  if (startsAt >= endsAt) return applicationFailure("Meeting end must follow its start.", "validation");
  const schedule = await ensureSchedule(actor, repository, input);
  if (!schedule.ok) return applicationFailure("Unable to prepare today's schedule.", schedule.error.code);
  const saved = await repository.insertMeeting(actor, {
    localDate: input.date, routineBlockId: null, title, kind: "meeting", startsAt, endsAt,
    budgetMinutes: Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 60000),
    projectId: null, areaId: null, sortOrder: 0,
  });
  return saved.ok ? applicationSuccess(saved.value) : applicationFailure("Unable to add the meeting.", saved.error.code);
}
