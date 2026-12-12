import type { AuthenticatedActor } from "../auth/actor";
import type { RepositoryResult } from "../shared/result";

export type TimerSessionRecord = Readonly<{
  id: string;
  taskId: string;
  workBlockId?: string | null;
  projectId?: string | null;
  projectName?: string | null;
  handoffNote?: string | null;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  taskTitle: string | null;
}>;

export type StartableTask = Readonly<{
  eligible: boolean;
  reason: string | null;
  taskTitle: string | null;
}>;

export interface TimerSessionRepository {
  listOpenSessions(actor: AuthenticatedActor): Promise<RepositoryResult<TimerSessionRecord[]>>;
  /** Complete owner history for totals, independent of display/history limits. */
  listSummarySessions(actor: AuthenticatedActor): Promise<RepositoryResult<TimerSessionRecord[]>>;
  getStartableTask(
    actor: AuthenticatedActor,
    input: Readonly<{ taskId: string }>,
  ): Promise<RepositoryResult<StartableTask | null>>;
  findSessionByOperation(
    actor: AuthenticatedActor,
    input: Readonly<{ mcpOperationId: string; mcpClientId: string }>,
  ): Promise<RepositoryResult<TimerSessionRecord | null>>;
  findSessionById(
    actor: AuthenticatedActor,
    input: Readonly<{ sessionId: string }>,
  ): Promise<RepositoryResult<TimerSessionRecord | null>>;
  insertOpenSession(
    actor: AuthenticatedActor,
    input: Readonly<{
      taskId: string;
      startedAtIso: string;
      workBlockId?: string;
      mcpOperationId?: string;
      mcpClientId?: string;
    }>,
  ): Promise<RepositoryResult<TimerSessionRecord>>;
  finalizeOpenSession(
    actor: AuthenticatedActor,
    input: Readonly<{ sessionId: string; endedAtIso: string; durationSeconds: number; handoffNote?: string | null }>,
  ): Promise<RepositoryResult<boolean>>;
}

export type TimerSessionFilters = Readonly<{
  limit: number;
  includeClosed: boolean;
  startUtcIso?: string;
  endUtcIso?: string;
  projectId?: string;
  taskId?: string;
}>;

export interface TimerSessionHistoryRepository {
  listSessions(actor: AuthenticatedActor, input: TimerSessionFilters): Promise<RepositoryResult<TimerSessionRecord[]>>;
}

export type CompletedSessionTiming = Readonly<{
  startedAtIso: string;
  endedAtIso: string;
  durationSeconds: number;
  handoffNote?: string | null;
}>;

export interface TimerSessionTimingRepository extends TimerSessionRepository {
  getLoggableTask(actor: AuthenticatedActor, input: Readonly<{ taskId: string }>): Promise<RepositoryResult<StartableTask | null>>;
  /** Insert all day segments in one atomic statement; return the first row for replay. */
  insertCompletedSessions(actor: AuthenticatedActor, input: Readonly<{
    taskId: string;
    segments: readonly CompletedSessionTiming[];
    mcpOperationId?: string;
    mcpClientId?: string;
  }>): Promise<RepositoryResult<TimerSessionRecord>>;
  updateCompletedSession(actor: AuthenticatedActor, input: CompletedSessionTiming & Readonly<{
    sessionId: string;
    updatedAtIso: string;
  }>): Promise<RepositoryResult<TimerSessionRecord | null>>;
  /**
   * Half-open overlap probe over the owner's closed and running sessions.
   * Adjacent intervals (`existing.ended_at === startedAtIso` or
   * `endedAtIso === existing.started_at`) do not overlap.
   */
  findOverlappingSession(
    actor: AuthenticatedActor,
    input: Readonly<{ startedAtIso: string; endedAtIso: string; excludeSessionId?: string }>,
  ): Promise<RepositoryResult<TimerSessionRecord | null>>;
}
