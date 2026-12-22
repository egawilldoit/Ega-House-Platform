import type { TimerSessionItem } from "@ega/contracts/mobile";
import { getLocalDayWindow, getLocalDateInTimezone } from "@ega/domain";

import {
  formatDurationLabel,
  getSessionDurationSeconds,
  getSessionOverlapSeconds,
  type DayWindow,
} from "../shared/duration";
import type { AuthenticatedActor } from "../auth/actor";
import { applicationFailure, applicationSuccess, type ApplicationResult } from "../shared/result";
import { resolveTimeContext, type TimeContextRepository } from "../shared/time-context";
import type { CompletedSessionTiming, TimerSessionHistoryRepository, TimerSessionRecord, TimerSessionRepository, TimerSessionTimingRepository } from "./ports";

/**
 * Canonical timer failure messages. Transport layers map these to protocol
 * error codes without duplicating the wording.
 */
export const TIMER_ALREADY_RUNNING_MESSAGE =
  "A timer is already running. Stop it before starting a new one.";
export const TIMER_TASK_UNAVAILABLE_MESSAGE = "Task is unavailable.";
export const TIMER_NO_OPEN_SESSION_MATCH_MESSAGE =
  "No running timer session matches this request.";
export const TIMER_SESSION_NO_LONGER_RUNNING_MESSAGE =
  "That timer session is no longer running.";
export const TIMER_SESSION_ID_REQUIRED_MESSAGE =
  "A timer session id is required to stop the timer.";
export const TIMER_SESSION_OVERLAP_MESSAGE =
  "This session overlaps an existing timer session for this owner.";
export const TIMER_BACKDATED_SWITCH_MESSAGE =
  "A timer switch cannot be backdated with a start time.";

const STRICT_ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;
const MAX_FUTURE_SKEW_MS = 60_000;
const MAX_BACKDATE_MS = 12 * 3600_000;
const MAX_TIMER_SESSION_RANGE_MS = 31 * 86400_000;

/**
 * Parse a strict ISO instant with an explicit timezone offset or Z. Returns
 * epoch milliseconds, or null for malformed, impossible, or naive timestamps.
 */
export function parseStrictIsoTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || !STRICT_ISO_TIMESTAMP_PATTERN.test(value)) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  // Date.parse normalizes impossible dates such as February 30; reject them.
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) return null;
  return parsed;
}

export function toTimerSessionItem(session: TimerSessionRecord): TimerSessionItem {
  return {
    id: session.id,
    taskId: session.taskId,
    taskTitle: session.taskTitle ?? "Untitled task",
    projectName: session.projectName ?? null,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
  };
}

export async function listTimerSessions(
  actor: AuthenticatedActor,
  repository: TimerSessionHistoryRepository,
  input: Readonly<{ from: unknown; to: unknown }>,
  options: Readonly<{ limit?: number }> = {},
): Promise<ApplicationResult<TimerSessionItem[]>> {
  const fromMs = parseStrictIsoTimestamp(input.from);
  const toMs = parseStrictIsoTimestamp(input.to);
  if (fromMs === null || toMs === null) {
    return applicationFailure(
      "Both from and to must be valid ISO timestamps with an explicit timezone offset or Z.",
      "validation",
    );
  }
  if (toMs <= fromMs) return applicationFailure("to must be after from.", "validation");
  if (toMs - fromMs > MAX_TIMER_SESSION_RANGE_MS) {
    return applicationFailure("Timer session range cannot exceed 31 days.", "validation");
  }

  const fromIso = new Date(fromMs).toISOString();
  const toIso = new Date(toMs).toISOString();
  const limit = options.limit ?? 500;
  const result = await repository.listSessions(actor, {
    limit,
    includeClosed: true,
    startUtcIso: fromIso,
    endUtcIso: toIso,
  });
  if (!result.ok) return applicationFailure("Unable to load timer sessions right now.");

  const sessions = result.value
    .filter((session) => {
      const startMs = Date.parse(session.startedAt);
      const endMs = session.endedAt === null ? null : Date.parse(session.endedAt);
      return Number.isFinite(startMs)
        && startMs < toMs
        && (endMs === null || (Number.isFinite(endMs) && endMs > fromMs));
    })
    .sort((left, right) => {
      const difference = Date.parse(left.startedAt) - Date.parse(right.startedAt);
      return difference !== 0 ? difference : left.id.localeCompare(right.id);
    })
    .slice(0, limit)
    .map(toTimerSessionItem);
  return applicationSuccess(sessions);
}

export type TimerActiveSession = Readonly<{
  sessionId: string;
  taskId: string;
  startedAt: string;
  elapsedLabel: string;
  taskTitle: string;
  workBlockId?: string;
}>;

export type TimerSummary = Readonly<{
  trackedTodaySeconds: number;
  trackedTodayLabel: string;
  trackedTotalSeconds: number;
  trackedTotalLabel: string;
  sessionsTodayCount: number;
  longestSessionSeconds: number | null;
  longestSessionLabel: string | null;
  longestSessionTaskTitle: string | null;
}>;

export type TimerWorkspace = Readonly<{
  activeSession: TimerActiveSession | null;
  summary: TimerSummary;
}>;

/**
 * Result of an idempotent stop request. `already_stopped` is a successful
 * acknowledgement for a session that was already finalized by an earlier or
 * concurrent request; it performs no second write.
 */
export type TimerStopOutcome = Readonly<{
  status: "stopped" | "already_stopped";
  sessionId: string;
  taskId: string;
}>;

export function summarizeTimerSessions(
  sessions: readonly TimerSessionRecord[],
  nowIso: string,
  todayWindow?: DayWindow,
): TimerSummary {
  // Canonical Today window is ResolvedTimeContext.dayWindow or @ega/domain getLocalDayWindow.
  // Fallback is UTC-based and server-TZ independent.
  const window: DayWindow =
    todayWindow ??
    (() => {
      const now = new Date(nowIso);
      if (Number.isNaN(now.getTime())) return { startIso: nowIso, endIso: nowIso };
      const dateStr = now.toISOString().slice(0, 10);
      try {
        const canonical = getLocalDayWindow("UTC", dateStr);
        // Timer Today tracks [dayStart, now) within the canonical day, not full 24h.
        const endIso = nowIso < canonical.endUtcIso ? nowIso : canonical.endUtcIso;
        return { startIso: canonical.startUtcIso, endIso };
      } catch {
        return { startIso: nowIso, endIso: nowIso };
      }
    })();
  const durations = sessions.map(
    (session) => ({ session, seconds: getSessionDurationSeconds(session, nowIso) }),
  );

  let trackedTodaySeconds = 0;
  let sessionsTodayCount = 0;
  for (const { session } of durations) {
    const overlap = getSessionOverlapSeconds(session, window, nowIso);
    if (overlap > 0) {
      trackedTodaySeconds += overlap;
      sessionsTodayCount += 1;
    }
  }

  let longest: { seconds: number; taskTitle: string | null } | null = null;
  for (const { session, seconds } of durations) {
    if (!longest || seconds > longest.seconds) {
      longest = { seconds, taskTitle: session.taskTitle ?? "Untitled task" };
    }
  }

  const trackedTotalSeconds = durations.reduce((sum, entry) => sum + entry.seconds, 0);

  return {
    trackedTodaySeconds,
    trackedTodayLabel: formatDurationLabel(trackedTodaySeconds),
    trackedTotalSeconds,
    trackedTotalLabel: formatDurationLabel(trackedTotalSeconds),
    sessionsTodayCount,
    longestSessionSeconds: longest?.seconds ?? null,
    longestSessionLabel: typeof longest?.seconds === "number" ? formatDurationLabel(longest.seconds) : null,
    longestSessionTaskTitle: longest?.taskTitle ?? null,
  };
}

function toActiveSession(
  session: TimerSessionRecord,
  nowIso: string,
): TimerActiveSession {
  return {
    sessionId: session.id,
    taskId: session.taskId,
    startedAt: session.startedAt,
    elapsedLabel: formatDurationLabel(getSessionDurationSeconds(session, nowIso)),
    taskTitle: session.taskTitle ?? "Untitled task",
    ...(session.workBlockId ? { workBlockId: session.workBlockId } : {}),
  };
}

export async function getTimerWorkspace(
  actor: AuthenticatedActor,
  repository: TimerSessionRepository,
  timeContextRepository: TimeContextRepository,
  input: Readonly<{ now?: Date; timezone?: unknown }> = {},
): Promise<ApplicationResult<TimerWorkspace>> {
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) {
    return applicationFailure("Current time is invalid.");
  }
  const nowIso = now.toISOString();
  const requestedTimezone =
    typeof input.timezone === "string" ? input.timezone.trim() : null;

  const timeContextResult = await resolveTimeContext(actor, timeContextRepository, {
    requestedTimezone: requestedTimezone ?? undefined,
    now,
  });
  if (!timeContextResult.ok) {
    return applicationFailure("Unable to load the timer workspace right now.");
  }

  const dayWindow = timeContextResult.data.dayWindow;
  const window: DayWindow = {
    startIso: dayWindow.startUtcIso,
    endIso: nowIso < dayWindow.endUtcIso ? nowIso : dayWindow.endUtcIso,
  };

  const [openResult, recentResult] = await Promise.all([
    repository.listOpenSessions(actor),
    repository.listSummarySessions(actor),
  ]);

  if (!openResult.ok) return applicationFailure("Unable to load the timer workspace right now.");
  if (!recentResult.ok) return applicationFailure("Unable to load the timer workspace right now.");

  const openSessions = [...openResult.value].sort((left, right) =>
    right.startedAt.localeCompare(left.startedAt),
  );
  const activeSession = openSessions[0] ? toActiveSession(openSessions[0], nowIso) : null;

  return applicationSuccess({
    activeSession,
    summary: summarizeTimerSessions(recentResult.value, nowIso, window),
  });
}

export async function startTaskSession(
  actor: AuthenticatedActor,
  repository: TimerSessionRepository & Pick<TimerSessionTimingRepository, "findOverlappingSession">,
  input: Readonly<{
    taskId: unknown;
    workBlockId?: string;
    switchFromSessionId?: string;
    /** ISO instant for a backdated start; omitted means now. */
    startedAt?: string;
    mcpOperationId?: string;
    mcpClientId?: string;
  }>,
  options: Readonly<{
    now?: Date;
    resolveWorkBlockId?: (now: Date) => Promise<ApplicationResult<string>>;
  }> = {},
): Promise<ApplicationResult<TimerActiveSession>> {
  const taskId = String(input.taskId ?? "").trim();
  if (!taskId) return applicationFailure("Task is required.");

  const now = options.now ?? new Date();
  if (!Number.isFinite(now.getTime())) return applicationFailure("Current time is invalid.");
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  const operationIdentity = input.mcpOperationId && input.mcpClientId
    ? { mcpOperationId: input.mcpOperationId, mcpClientId: input.mcpClientId }
    : null;

  // A retry after the domain INSERT committed must replay before validating
  // mutable task state. The operation index is the canonical proof that this
  // is the original timer start, even if the task changed after the crash.
  if (operationIdentity) {
    const replayResult = await repository.findSessionByOperation(actor, operationIdentity);
    if (!replayResult.ok) return applicationFailure("Unable to verify the timer operation right now.");
    if (replayResult.value) return applicationSuccess(toActiveSession(replayResult.value, nowIso));
  }

  let startedAtIso = nowIso;
  if (input.startedAt !== undefined) {
    if (input.switchFromSessionId) return applicationFailure(TIMER_BACKDATED_SWITCH_MESSAGE);
    const requestedStartMs = parseStrictIsoTimestamp(input.startedAt);
    if (requestedStartMs === null) {
      return applicationFailure(
        "Start time must be a valid ISO timestamp with an explicit timezone offset or Z.",
      );
    }
    if (requestedStartMs > nowMs + MAX_FUTURE_SKEW_MS) {
      return applicationFailure("Start time cannot be in the future.");
    }
    const startMs = Math.min(requestedStartMs, nowMs);
    if (nowMs - startMs > MAX_BACKDATE_MS) {
      return applicationFailure("Start time cannot be more than 12 hours in the past.");
    }
    startedAtIso = new Date(startMs).toISOString();

    const overlapResult = await repository.findOverlappingSession(actor, {
      startedAtIso,
      endedAtIso: nowIso,
    });
    if (!overlapResult.ok) return applicationFailure("Unable to verify timer overlaps right now.");
    if (overlapResult.value) return applicationFailure(TIMER_SESSION_OVERLAP_MESSAGE, "conflict");
  }

  const taskResult = await repository.getStartableTask(actor, { taskId });
  if (!taskResult.ok) return applicationFailure("Unable to verify the task right now.");
  if (!taskResult.value) return applicationFailure(TIMER_TASK_UNAVAILABLE_MESSAGE);
  if (!taskResult.value.eligible) {
    return applicationFailure(taskResult.value.reason ?? "This task cannot start a timer.");
  }

  let workBlockId = input.workBlockId;
  if (options.resolveWorkBlockId) {
    const block = await options.resolveWorkBlockId(now);
    if (!block.ok) return block;
    workBlockId = block.data;
  }

  // A fenced MCP create must reach the domain INSERT before the open-session
  // pre-check. After a crash, the operation index is the canonical replay
  // proof; the pre-check alone cannot distinguish replay from a new timer.
  if (input.switchFromSessionId) {
    const stopped = await stopTaskSession(actor, repository, { sessionId: input.switchFromSessionId }, options);
    if (!stopped.ok) return stopped;
  }
  if (!operationIdentity) {
    const openResult = await repository.listOpenSessions(actor);
    if (!openResult.ok) return applicationFailure("Unable to verify running timers right now.");
    if (openResult.value.length > 0) {
      return applicationFailure(TIMER_ALREADY_RUNNING_MESSAGE);
    }
  }

  const insertResult = await repository.insertOpenSession(actor, {
    taskId,
    startedAtIso,
    ...(workBlockId ? { workBlockId } : {}),
    ...(operationIdentity ?? {}),
  });
  if (!insertResult.ok) {
    return applicationFailure(
      insertResult.error.code === "conflict"
        ? TIMER_ALREADY_RUNNING_MESSAGE
        : "Unable to start the timer right now.",
    );
  }

  return applicationSuccess(toActiveSession(insertResult.value, nowIso));
}

export async function stopTaskSession(
  actor: AuthenticatedActor,
  repository: TimerSessionRepository,
  input: Readonly<{ sessionId?: unknown; handoffNote?: string | null; /** ISO instant work really ended; omitted means now. */ endedAt?: string }>,
  options: Readonly<{ now?: Date }> = {},
): Promise<ApplicationResult<TimerStopOutcome>> {
  const sessionId = String(input.sessionId ?? "").trim();
  if (!sessionId) return applicationFailure(TIMER_SESSION_ID_REQUIRED_MESSAGE);

  const note = normalizeTimerHandoffNote(input.handoffNote);
  if (!note.ok) return note;

  // Stop must target the exact session the caller observed. Falling back to a
  // "newest open" session can end a different device's newer timer.
  const foundResult = await repository.findSessionById(actor, { sessionId });
  if (!foundResult.ok) return applicationFailure("Unable to load running timers right now.");
  const session = foundResult.value;
  if (!session) return applicationFailure(TIMER_NO_OPEN_SESSION_MATCH_MESSAGE);

  if (session.endedAt !== null) {
    return applicationSuccess({
      status: "already_stopped",
      sessionId: session.id,
      taskId: session.taskId,
    });
  }

  const now = options.now ?? new Date();
  if (!Number.isFinite(now.getTime())) return applicationFailure("Current time is invalid.");
  const nowMs = now.getTime();
  let endedAtIso = now.toISOString();
  if (input.endedAt !== undefined) {
    const requestedEndMs = parseStrictIsoTimestamp(input.endedAt);
    if (requestedEndMs === null) {
      return applicationFailure(
        "End time must be a valid ISO timestamp with an explicit timezone offset or Z.",
      );
    }
    if (requestedEndMs > nowMs + MAX_FUTURE_SKEW_MS) {
      return applicationFailure("End time cannot be in the future.");
    }
    const endMs = Math.min(requestedEndMs, nowMs);
    const sessionStartMs = Date.parse(session.startedAt);
    if (!Number.isFinite(sessionStartMs) || endMs <= sessionStartMs) {
      return applicationFailure("End time must be after the session start time.");
    }
    endedAtIso = new Date(endMs).toISOString();
  }
  const durationSeconds = getSessionDurationSeconds(session, endedAtIso);

  const finalizeResult = await repository.finalizeOpenSession(actor, {
    sessionId: session.id,
    endedAtIso,
    durationSeconds,
    ...(input.handoffNote !== undefined ? { handoffNote: note.data } : {}),
  });
  if (!finalizeResult.ok) return applicationFailure("Unable to stop the timer right now.");
  if (finalizeResult.value) {
    return applicationSuccess({
      status: "stopped",
      sessionId: session.id,
      taskId: session.taskId,
    });
  }

  // A concurrent request finalized the row between our read and UPDATE. Re-read
  // the same id: an ended row is an idempotent success; a still-open row means
  // the fenced write failed for another reason.
  const rereadResult = await repository.findSessionById(actor, { sessionId });
  if (!rereadResult.ok) return applicationFailure("Unable to load running timers right now.");
  if (rereadResult.value?.endedAt) {
    return applicationSuccess({
      status: "already_stopped",
      sessionId: rereadResult.value.id,
      taskId: rereadResult.value.taskId,
    });
  }

  return applicationFailure(TIMER_SESSION_NO_LONGER_RUNNING_MESSAGE);
}

export type LogPastTaskSessionInput = Readonly<{
  taskId: string;
  startedAt: string;
  endedAt: string;
  timezone?: string;
  handoffNote?: string | null;
  mcpOperationId?: string;
  mcpClientId?: string;
}>;

export type UpdateTaskSessionTimingInput = Readonly<{
  sessionId: string;
  startedAt: string;
  endedAt: string;
  handoffNote?: string | null;
}>;

function normalizeTimerHandoffNote(note: unknown): ApplicationResult<string | null> {
  if (note === undefined || note === null) return applicationSuccess(null);
  if (typeof note !== "string") return applicationFailure("Handoff note must be a string or null.");
  const trimmed = note.trim();
  if (trimmed.length > 1000) return applicationFailure("Handoff note must be 1000 characters or fewer.");
  return applicationSuccess(trimmed || null);
}

function validateCompletedTiming(
  input: Readonly<{ startedAt: string; endedAt: string; handoffNote?: string | null }>,
  now: Date,
): ApplicationResult<CompletedSessionTiming> {
  const start = parseStrictIsoTimestamp(input.startedAt);
  const end = parseStrictIsoTimestamp(input.endedAt);
  if (start === null || end === null) {
    return applicationFailure("Start and end must be valid ISO timestamps with an explicit timezone offset or Z.");
  }
  if (!Number.isFinite(now.getTime())) return applicationFailure("Current time is invalid.");
  if (end <= start) return applicationFailure("End time must be after start time.");
  if (end > now.getTime() + 60_000) return applicationFailure("End time cannot be in the future.");
  if (end - start > 7 * 86400_000) return applicationFailure("A session cannot span more than 7 days.");
  const note = normalizeTimerHandoffNote(input.handoffNote);
  if (!note.ok) return note;
  return applicationSuccess({
    startedAtIso: new Date(start).toISOString(),
    endedAtIso: new Date(end).toISOString(),
    durationSeconds: Math.floor((end - start) / 1000),
    ...(input.handoffNote !== undefined ? { handoffNote: note.data } : {}),
  });
}

/** Actual execution evidence only: this use case never changes planning state. */
export async function logPastTaskSession(
  actor: AuthenticatedActor,
  repository: TimerSessionTimingRepository,
  timeContextRepository: TimeContextRepository,
  input: LogPastTaskSessionInput,
  options: Readonly<{ now?: Date }> = {},
): Promise<ApplicationResult<TimerSessionRecord>> {
  const now = options.now ?? new Date();
  const timing = validateCompletedTiming(input, now);
  if (!timing.ok) return timing;
  const taskId = input.taskId.trim();
  if (!taskId) return applicationFailure("Task is required.");
  if (Boolean(input.mcpOperationId) !== Boolean(input.mcpClientId)) {
    return applicationFailure("Both MCP operation and client ids are required.");
  }
  if (input.mcpOperationId && input.mcpClientId) {
    const replay = await repository.findSessionByOperation(actor, { mcpOperationId: input.mcpOperationId, mcpClientId: input.mcpClientId });
    if (!replay.ok) return applicationFailure("Unable to verify the timer operation right now.");
    if (replay.value) return applicationSuccess(replay.value);
  }
  const overlap = await repository.findOverlappingSession(actor, {
    startedAtIso: timing.data.startedAtIso,
    endedAtIso: timing.data.endedAtIso,
  });
  if (!overlap.ok) return applicationFailure("Unable to verify timer overlaps right now.");
  if (overlap.value) return applicationFailure(TIMER_SESSION_OVERLAP_MESSAGE, "conflict");
  const task = await repository.getLoggableTask(actor, { taskId });
  if (!task.ok) return applicationFailure("Unable to verify the task right now.");
  if (!task.value) return applicationFailure(TIMER_TASK_UNAVAILABLE_MESSAGE);
  if (!task.value.eligible) return applicationFailure(task.value.reason ?? "This task cannot receive logged sessions.");
  const context = await resolveTimeContext(actor, timeContextRepository, { requestedTimezone: input.timezone, now });
  if (!context.ok) return context;
  const segments: CompletedSessionTiming[] = [];
  let cursor = Date.parse(timing.data.startedAtIso);
  const end = Date.parse(timing.data.endedAtIso);
  while (cursor < end) {
    const day = getLocalDayWindow(context.data.timezone, getLocalDateInTimezone(new Date(cursor), context.data.timezone));
    const segmentEnd = Math.min(end, Date.parse(day.endUtcIso));
    segments.push({
      ...timing.data,
      startedAtIso: new Date(cursor).toISOString(),
      endedAtIso: new Date(segmentEnd).toISOString(),
      durationSeconds: Math.floor((segmentEnd - cursor) / 1000),
    });
    cursor = segmentEnd;
  }
  const inserted = await repository.insertCompletedSessions(actor, {
    taskId, segments, mcpOperationId: input.mcpOperationId, mcpClientId: input.mcpClientId,
  });
  return inserted.ok ? applicationSuccess(inserted.value) : applicationFailure("Unable to log this session right now.");
}

export async function updateTaskSessionTiming(
  actor: AuthenticatedActor,
  repository: TimerSessionTimingRepository,
  input: UpdateTaskSessionTimingInput,
  options: Readonly<{ now?: Date }> = {},
): Promise<ApplicationResult<TimerSessionRecord>> {
  const now = options.now ?? new Date();
  const timing = validateCompletedTiming(input, now);
  if (!timing.ok) return timing;
  const sessionId = input.sessionId.trim();
  if (!sessionId) return applicationFailure("Session is required.");
  const existing = await repository.findSessionById(actor, { sessionId });
  if (!existing.ok) return applicationFailure("Unable to load this session right now.");
  if (!existing.value) return applicationFailure("Session not found.");
  if (existing.value.endedAt === null) return applicationFailure("Only completed sessions can be edited right now.");
  const overlap = await repository.findOverlappingSession(actor, {
    startedAtIso: timing.data.startedAtIso,
    endedAtIso: timing.data.endedAtIso,
    excludeSessionId: sessionId,
  });
  if (!overlap.ok) return applicationFailure("Unable to verify timer overlaps right now.");
  if (overlap.value) return applicationFailure(TIMER_SESSION_OVERLAP_MESSAGE, "conflict");
  // Match the web editor: correct the single completed row in place. Readers
  // clip interval overlaps to owner-local days, including cross-midnight rows.
  const updated = await repository.updateCompletedSession(actor, { sessionId, ...timing.data, updatedAtIso: now.toISOString() });
  if (!updated.ok) return applicationFailure("Unable to update this session right now.");
  if (!updated.value) return applicationFailure("Only completed sessions can be edited right now.");
  return applicationSuccess(updated.value);
}
