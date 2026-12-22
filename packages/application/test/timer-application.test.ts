import assert from "node:assert/strict";
import test from "node:test";

import {
  createAuthenticatedActor,
  getTimerWorkspace,
  listTimerSessions,
  logPastTaskSession,
  updateTaskSessionTiming,
  type CompletedSessionTiming,
  type TimerSessionFilters,
  type TimerSessionTimingRepository,
  startTaskSession,
  stopTaskSession,
  TIMER_BACKDATED_SWITCH_MESSAGE,
  TIMER_SESSION_OVERLAP_MESSAGE,
  summarizeTimerSessions,
  type AuthenticatedActor,
  type RepositoryResult,
  type StartableTask,
  type TimeContextRepository,
  type TimerSessionRecord,
} from "../src/index";

function ok<T>(value: T): RepositoryResult<T> {
  return { ok: true, value };
}

class FakeTimeContextRepo implements TimeContextRepository {
  constructor(private stored: string | null = null) {}
  async getTimezone(): Promise<RepositoryResult<string | null>> {
    return ok(this.stored);
  }
  async setTimezone(_actor: AuthenticatedActor, timezone: string): Promise<RepositoryResult<string>> {
    this.stored = timezone;
    return ok(timezone);
  }
}

class FakeTimerRepository implements TimerSessionTimingRepository {
  sessions: TimerSessionRecord[] = [];
  finalized: Array<{ sessionId: string; endedAtIso: string; durationSeconds: number }> = [];
  nextId = 1;
  startableOverride: StartableTask | null = null;
  insertFailure: { code: "conflict" | "unknown" } | null = null;
  operationSessions = new Map<string, TimerSessionRecord>();
  private owners = new Map<string, string>();
  /** Simulates two devices whose pre-check reads raced ahead of the INSERT. */
  suppressOpenVisibility = false;
  /** Simulates a concurrent device winning the finalize between read and UPDATE. */
  loseFinalizeRace = false;
  listSessionsCalls = 0;

  seed(session: Partial<TimerSessionRecord> & { id: string }, ownerId = "user-timer") {
    this.sessions.push({
      taskId: "task-1",
      startedAt: "2026-08-10T08:00:00.000Z",
      endedAt: null,
      durationSeconds: null,
      taskTitle: "Seeded task",
      ...session,
    });
    this.owners.set(session.id, ownerId);
  }

  private owns(actor: AuthenticatedActor, sessionId: string) {
    return this.owners.get(sessionId) === actor.userId;
  }

  async listOpenSessions(actor: AuthenticatedActor) {
    if (this.suppressOpenVisibility) return ok([]);
    return ok(
      this.sessions.filter(
        (session) => session.endedAt === null && this.owns(actor, session.id),
      ),
    );
  }

  async listSummarySessions(actor: AuthenticatedActor) {
    return ok(this.sessions.filter(session => this.owns(actor, session.id)));
  }

  async listSessions(actor: AuthenticatedActor, input: TimerSessionFilters) {
    this.listSessionsCalls += 1;
    const rows = this.sessions
      .filter(
        (session) =>
          this.owns(actor, session.id)
          && (!input.endUtcIso || Date.parse(session.startedAt) < Date.parse(input.endUtcIso))
          && (
            !input.startUtcIso
            || session.endedAt === null
            || Date.parse(session.endedAt) >= Date.parse(input.startUtcIso)
          ),
      )
      .sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt))
      .slice(0, input.limit);
    return ok(rows);
  }

  async getStartableTask(actor: AuthenticatedActor, input: { taskId: string }) {
    void actor;
    if (this.startableOverride) return ok(this.startableOverride);
    if (input.taskId !== "task-1") return ok(null);
    return ok({ eligible: true, reason: null, taskTitle: "Seeded task" });
  }

  async findSessionByOperation(
    actor: AuthenticatedActor,
    input: { mcpOperationId: string; mcpClientId: string },
  ) {
    void actor;
    return ok(this.operationSessions.get(`${input.mcpClientId}:${input.mcpOperationId}`) ?? null);
  }

  async findSessionById(actor: AuthenticatedActor, input: { sessionId: string }) {
    const session = this.sessions.find(
      (candidate) => candidate.id === input.sessionId && this.owns(actor, candidate.id),
    );
    return ok(session ?? null);
  }

  async findOverlappingSession(
    actor: AuthenticatedActor,
    input: { startedAtIso: string; endedAtIso: string; excludeSessionId?: string },
  ) {
    const start = Date.parse(input.startedAtIso);
    const end = Date.parse(input.endedAtIso);
    const session = this.sessions.find(
      (candidate) =>
        this.owns(actor, candidate.id)
        && candidate.id !== input.excludeSessionId
        && Date.parse(candidate.startedAt) < end
        && (candidate.endedAt === null || Date.parse(candidate.endedAt) > start),
    );
    return ok(session ?? null);
  }

  async insertOpenSession(
    actor: AuthenticatedActor,
    input: {
      taskId: string;
      startedAtIso: string;
      workBlockId?: string;
      mcpOperationId?: string;
      mcpClientId?: string;
    },
  ) {
    if (this.insertFailure) return { ok: false as const, error: this.insertFailure };
    const operationKey = input.mcpOperationId && input.mcpClientId
      ? `${input.mcpClientId}:${input.mcpOperationId}`
      : null;
    if (operationKey) {
      const existing = this.operationSessions.get(operationKey);
      if (existing) return ok(existing);
    }
    // Enforce the partial unique index task_sessions_owner_open_unique.
    if (
      this.sessions.some(
        (session) => session.endedAt === null && this.owns(actor, session.id),
      )
    ) {
      return { ok: false as const, error: { code: "conflict" as const } };
    }
    const session: TimerSessionRecord = {
      id: `session-${this.nextId++}`,
      taskId: input.taskId,
      startedAt: input.startedAtIso,
      workBlockId: input.workBlockId,
      endedAt: null,
      durationSeconds: null,
      taskTitle: "Seeded task",
    };
    this.sessions.push(session);
    this.owners.set(session.id, actor.userId);
    if (operationKey) this.operationSessions.set(operationKey, session);
    return ok(session);
  }

  async getLoggableTask(actor: AuthenticatedActor, input: { taskId: string }) {
    return this.getStartableTask(actor, input);
  }

  async insertCompletedSessions(actor: AuthenticatedActor, input: {
    taskId: string; segments: readonly CompletedSessionTiming[]; mcpOperationId?: string; mcpClientId?: string;
  }) {
    const rows = input.segments.map(segment => ({
      id: `session-${this.nextId++}`, taskId: input.taskId, startedAt: segment.startedAtIso,
      endedAt: segment.endedAtIso, durationSeconds: segment.durationSeconds,
      handoffNote: segment.handoffNote ?? null, taskTitle: "Seeded task",
    }));
    this.sessions.push(...rows);
    for (const row of rows) this.owners.set(row.id, actor.userId);
    if (input.mcpOperationId && input.mcpClientId) this.operationSessions.set(`${input.mcpClientId}:${input.mcpOperationId}`, rows[0]);
    return ok(rows[0]);
  }

  async updateCompletedSession(actor: AuthenticatedActor, input: CompletedSessionTiming & { sessionId: string }) {
    const row = this.sessions.find(session => session.id === input.sessionId && this.owns(actor, session.id) && session.endedAt !== null);
    if (!row) return ok(null);
    const updated = { ...row, startedAt: input.startedAtIso, endedAt: input.endedAtIso, durationSeconds: input.durationSeconds,
      ...(input.handoffNote !== undefined ? { handoffNote: input.handoffNote } : {}), };
    this.sessions = this.sessions.map(session => session.id === row.id ? updated : session);
    return ok(updated);
  }

  async finalizeOpenSession(
    actor: AuthenticatedActor,
    input: { sessionId: string; endedAtIso: string; durationSeconds: number; handoffNote?: string | null },
  ) {
    const session = this.sessions.find(
      (candidate) =>
        candidate.id === input.sessionId &&
        candidate.endedAt === null &&
        this.owns(actor, candidate.id),
    );
    if (!session) return ok(false);
    if (this.loseFinalizeRace) {
      // A concurrent device commits the same stop before our fenced UPDATE
      // lands. Our update affects zero rows; the winner's timing stands.
      this.sessions = this.sessions.map((candidate) =>
        candidate.id === input.sessionId && candidate.endedAt === null
          ? {
              ...candidate,
              endedAt: "2026-08-10T12:00:00.000Z",
              durationSeconds: 1,
            }
          : candidate,
      );
      return ok(false);
    }
    this.sessions = this.sessions.map((candidate) =>
      candidate.id === input.sessionId && candidate.endedAt === null
        ? { ...candidate, endedAt: input.endedAtIso, durationSeconds: input.durationSeconds, ...(input.handoffNote !== undefined ? { handoffNote: input.handoffNote } : {}) }
        : candidate,
    );
    this.finalized.push(input);
    return ok(true);
  }
}

const NOW = new Date("2026-08-10T12:00:00Z");

test("an MCP block timer switch replays before validating a changed block", async () => {
  const actor = createAuthenticatedActor("user-timer");
  const repository = new FakeTimerRepository();
  repository.seed({ id: "previous" });
  const input = {
    taskId: "task-1",
    switchFromSessionId: "previous",
    mcpOperationId: "operation",
    mcpClientId: "oauth-client",
  };
  const first = await startTaskSession(actor, repository, input, {
    now: NOW,
    resolveWorkBlockId: async () => ({ ok: true, data: "block-1" }),
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.data.workBlockId, "block-1");
  assert.equal(repository.finalized.length, 1);

  const replay = await startTaskSession(actor, repository, input, {
    now: new Date("2026-08-11T12:00:00Z"),
    resolveWorkBlockId: async () => assert.fail("Replay must use stored attribution"),
  });
  assert.equal(replay.ok, true);
  if (!replay.ok) return;
  assert.equal(replay.data.sessionId, first.data.sessionId);
  assert.equal(replay.data.workBlockId, "block-1");
  assert.equal(repository.finalized.length, 1);
  const open = await repository.listOpenSessions(actor);
  assert.equal(open.ok && open.value.length, 1);
});

test("start rejects a second open session (single-active invariant)", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");

  const first = await startTaskSession(actor, repository, { taskId: "task-1" }, { now: NOW });
  assert.equal(first.ok, true);

  const second = await startTaskSession(actor, repository, { taskId: "task-1" }, { now: NOW });
  assert.equal(second.ok, false);
  if (!second.ok) assert.match(second.errorMessage, /already running/);
  assert.equal(repository.sessions.length, 1);
});

test("start maps a repository insert conflict to the already-running domain message", async () => {
  const repository = new FakeTimerRepository();
  repository.insertFailure = { code: "conflict" };
  const actor = createAuthenticatedActor("user-timer");

  // Simulates the DB-level race loss: pre-check saw no open session, but the
  // partial unique index rejected the insert with SQLSTATE 23505.
  const result = await startTaskSession(actor, repository, { taskId: "task-1" }, { now: NOW });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.errorMessage, "A timer is already running. Stop it before starting a new one.");
  }
});

test("fenced timer start retries return the original session without a second effect", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  const identity = {
    mcpOperationId: "550e8400-e29b-41d4-a716-446655440000",
    mcpClientId: "mcp-client-a",
  };

  const first = await startTaskSession(actor, repository, { taskId: "task-1", ...identity }, { now: NOW });
  repository.startableOverride = {
    eligible: false,
    reason: "This task is archived.",
    taskTitle: "Archived",
  };
  const retry = await startTaskSession(actor, repository, { taskId: "task-1", ...identity }, { now: NOW });

  assert.equal(first.ok, true);
  assert.equal(retry.ok, true);
  if (first.ok && retry.ok) assert.equal(retry.data.sessionId, first.data.sessionId);
  assert.equal(repository.sessions.length, 1);
});

test("start keeps the generic failure message for non-conflict insert failures", async () => {
  const repository = new FakeTimerRepository();
  repository.insertFailure = { code: "unknown" };
  const actor = createAuthenticatedActor("user-timer");

  const result = await startTaskSession(actor, repository, { taskId: "task-1" }, { now: NOW });

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.errorMessage, "Unable to start the timer right now.");
});

test("start rejects ineligible tasks and unknown tasks", async () => {
  const actor = createAuthenticatedActor("user-timer");

  const archived = new FakeTimerRepository();
  archived.startableOverride = { eligible: false, reason: "This task is archived.", taskTitle: "Archived" };
  const archivedResult = await startTaskSession(actor, archived, { taskId: "task-1" }, { now: NOW });
  assert.equal(archivedResult.ok, false);
  if (!archivedResult.ok) assert.match(archivedResult.errorMessage, /archived/);
  assert.equal(archived.sessions.length, 0);

  const missing = new FakeTimerRepository();
  const missingResult = await startTaskSession(actor, missing, { taskId: "nope" }, { now: NOW });
  assert.equal(missingResult.ok, false);
  if (!missingResult.ok) assert.match(missingResult.errorMessage, /unavailable/);

  const blank = await startTaskSession(actor, missing, { taskId: "  " }, { now: NOW });
  assert.equal(blank.ok, false);
});

test("stop requires an explicit session id and never falls back to the newest open session", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  repository.seed({ id: "older", startedAt: "2026-08-10T07:00:00.000Z" });
  repository.seed({ id: "newer", startedAt: "2026-08-10T09:00:00.000Z" });

  const missing = await stopTaskSession(actor, repository, {}, { now: NOW });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.errorMessage, /session id/i);

  const blank = await stopTaskSession(actor, repository, { sessionId: "   " }, { now: NOW });
  assert.equal(blank.ok, false);
  assert.equal(repository.finalized.length, 0);
  assert.equal(repository.sessions.find((session) => session.id === "newer")?.endedAt, null);
});

test("stop finalizes only the exact target session with computed duration", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  repository.seed({ id: "older", startedAt: "2026-08-10T07:00:00.000Z" });
  repository.seed({ id: "newer", startedAt: "2026-08-10T09:00:00.000Z" });

  const explicit = await stopTaskSession(actor, repository, { sessionId: "older" }, { now: NOW });
  assert.equal(explicit.ok, true);
  if (explicit.ok) {
    assert.deepEqual(explicit.data, {
      status: "stopped",
      sessionId: "older",
      taskId: "task-1",
    });
  }
  assert.equal(repository.finalized[0].durationSeconds, 5 * 3600);
  assert.equal(repository.sessions.find((session) => session.id === "newer")?.endedAt, null);
});

test("duplicate stop acknowledges already_stopped without a second write or duration change", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  repository.seed({ id: "session-open" });

  const first = await stopTaskSession(
    actor,
    repository,
    { sessionId: "session-open" },
    { now: NOW },
  );
  const second = await stopTaskSession(
    actor,
    repository,
    { sessionId: "session-open" },
    { now: new Date("2026-08-10T13:00:00Z") },
  );

  assert.equal(first.ok, true);
  if (first.ok) assert.equal(first.data.status, "stopped");
  assert.equal(second.ok, true);
  if (second.ok) {
    assert.deepEqual(second.data, {
      status: "already_stopped",
      sessionId: "session-open",
      taskId: "task-1",
    });
  }
  assert.equal(repository.finalized.length, 1);
  const stopped = repository.sessions.find((session) => session.id === "session-open");
  assert.equal(stopped?.endedAt, NOW.toISOString());
  assert.equal(stopped?.durationSeconds, 4 * 3600);
});

test("concurrent finalize that wins the race is acknowledged as already_stopped", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  repository.seed({ id: "session-open", startedAt: "2026-08-10T11:00:00.000Z" });
  repository.loseFinalizeRace = true;

  const result = await stopTaskSession(
    actor,
    repository,
    { sessionId: "session-open" },
    { now: NOW },
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.data, {
      status: "already_stopped",
      sessionId: "session-open",
      taskId: "task-1",
    });
  }
  // Our fenced write lost; only the concurrent device's timing remains.
  assert.equal(repository.finalized.length, 0);
  const stopped = repository.sessions.find((session) => session.id === "session-open");
  assert.equal(stopped?.endedAt, "2026-08-10T12:00:00.000Z");
  assert.equal(stopped?.durationSeconds, 1);
});

test("a delayed stop of a prior session cannot end a newer open session", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  repository.seed({ id: "prior", startedAt: "2026-08-10T08:00:00.000Z" });
  repository.seed({ id: "newer", startedAt: "2026-08-10T11:00:00.000Z" });

  const stale = await stopTaskSession(
    actor,
    repository,
    { sessionId: "prior" },
    { now: NOW },
  );
  const retried = await stopTaskSession(
    actor,
    repository,
    { sessionId: "prior" },
    { now: new Date("2026-08-10T12:30:00Z") },
  );

  assert.equal(stale.ok, true);
  if (stale.ok) assert.equal(stale.data.status, "stopped");
  assert.equal(retried.ok, true);
  if (retried.ok) assert.equal(retried.data.status, "already_stopped");
  assert.equal(repository.finalized.length, 1);
  assert.equal(repository.sessions.find((session) => session.id === "newer")?.endedAt, null);
});

test("owner mismatch surfaces not-found and performs no write", async () => {
  const repository = new FakeTimerRepository();
  const owner = createAuthenticatedActor("user-timer");
  const otherOwner = createAuthenticatedActor("user-other");
  repository.seed({ id: "owned-session" }, owner.userId);

  const result = await stopTaskSession(
    otherOwner,
    repository,
    { sessionId: "owned-session" },
    { now: NOW },
  );

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.errorMessage, "No running timer session matches this request.");
  }
  assert.equal(repository.finalized.length, 0);
  assert.equal(
    repository.sessions.find((session) => session.id === "owned-session")?.endedAt,
    null,
  );
});

test("concurrent double start lets exactly one owner open session win", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  repository.suppressOpenVisibility = true;

  const [first, second] = await Promise.all([
    startTaskSession(actor, repository, { taskId: "task-1" }, { now: NOW }),
    startTaskSession(actor, repository, { taskId: "task-1" }, { now: NOW }),
  ]);

  const successes = [first, second].filter((result) => result.ok);
  const failures = [first, second].filter((result) => !result.ok);
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);
  if (!failures[0].ok) assert.match(failures[0].errorMessage, /already running/);
  assert.equal(
    repository.sessions.filter((session) => session.endedAt === null).length,
    1,
  );
});

test("cross-midnight stop duration is wall-clock across local midnight and is not extended", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  repository.seed({
    id: "midnight",
    startedAt: "2026-08-10T23:30:00.000Z",
  });

  const stopped = await stopTaskSession(
    actor,
    repository,
    { sessionId: "midnight" },
    { now: new Date("2026-08-11T00:30:00.000Z") },
  );
  const retry = await stopTaskSession(
    actor,
    repository,
    { sessionId: "midnight" },
    { now: new Date("2026-08-11T02:00:00.000Z") },
  );

  assert.equal(stopped.ok, true);
  assert.equal(repository.finalized[0].durationSeconds, 3600);
  assert.equal(retry.ok, true);
  if (retry.ok) assert.equal(retry.data.status, "already_stopped");
  assert.equal(repository.finalized.length, 1);
  assert.equal(
    repository.sessions.find((session) => session.id === "midnight")?.durationSeconds,
    3600,
  );
});

test("workspace exposes the newest open session and summary aggregates", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  repository.seed({
    id: "active",
    startedAt: "2026-08-10T11:00:00.000Z",
    taskTitle: "Focus work",
  });
  repository.seed({
    id: "earlier",
    startedAt: "2026-08-10T06:00:00.000Z",
    endedAt: "2026-08-10T07:00:00.000Z",
    durationSeconds: 3600,
    taskTitle: "Morning run",
  });

  const result = await getTimerWorkspace(actor, repository, new FakeTimeContextRepo(null), { now: NOW });
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.deepEqual(result.data.activeSession, {
    sessionId: "active",
    taskId: "task-1",
    startedAt: "2026-08-10T11:00:00.000Z",
    elapsedLabel: "1h 0m 0s",
    taskTitle: "Focus work",
  });

  assert.equal(result.data.summary.trackedTodaySeconds, 2 * 3600);
  assert.equal(result.data.summary.trackedTodayLabel, "2h 0m 0s");
  assert.equal(result.data.summary.trackedTotalSeconds, 2 * 3600);
  assert.equal(result.data.summary.sessionsTodayCount, 2);
  assert.equal(result.data.summary.longestSessionSeconds, 3600);
  assert.equal(result.data.summary.longestSessionTaskTitle, "Focus work");
});

test("workspace rejects an invalid current time without throwing", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");

  const result = await getTimerWorkspace(
    actor,
    repository,
    new FakeTimeContextRepo(null),
    { now: new Date(Number.NaN) },
  );

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.errorMessage, "Current time is invalid.");
});

test("workspace totals include sessions beyond the recent 150, including midnight overlap", async () => {
  const repository = new FakeTimerRepository();
  for (let index = 0; index < 150; index += 1) {
    repository.seed({ id: `recent-${index}`, startedAt: "2026-08-10T10:00:00Z",
      endedAt: "2026-08-10T10:00:01Z", durationSeconds: 1 });
  }
  repository.seed({ id: "older", startedAt: "2026-08-09T23:00:00Z",
    endedAt: "2026-08-10T01:00:00Z", durationSeconds: 7200 });
  const result = await getTimerWorkspace(createAuthenticatedActor("user-timer"), repository,
    new FakeTimeContextRepo("UTC"), { now: NOW });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.data.summary.trackedTotalSeconds, 7350);
  assert.equal(result.data.summary.trackedTodaySeconds, 3750);
  assert.equal(result.data.summary.sessionsTodayCount, 151);
  assert.equal(result.data.summary.longestSessionSeconds, 7200);
});

test("summarizeTimerSessions clamps open sessions to now for today overlap", () => {
  const summary = summarizeTimerEntries();
  assert.equal(summary.sessionsTodayCount, 2);
  assert.equal(summary.longestSessionSeconds, 9000);
});

function summarizeTimerEntries() {
  return summarizeTimerSessions(
    [
      {
        id: "a",
        taskId: "t1",
        startedAt: "2026-08-10T23:30:00.000Z",
        endedAt: null,
        durationSeconds: null,
        taskTitle: null,
      },
      {
        id: "b",
        taskId: "t2",
        startedAt: "2026-08-09T22:00:00.000Z",
        endedAt: "2026-08-10T00:30:00.000Z",
        durationSeconds: 9000,
        taskTitle: "Crosses midnight",
      },
    ],
    "2026-08-10T23:40:00.000Z",
  );
}

const PAST = { taskId: "task-1", startedAt: "2026-08-09T21:30:00Z", endedAt: "2026-08-09T23:30:00Z" };

test("past logging works with a live timer and splits at owner-local midnight with stable replay", async () => {
  const repository = new FakeTimerRepository();
  repository.seed({ id: "running" });
  const actor = createAuthenticatedActor("user-timer");
  const context = new FakeTimeContextRepo("Europe/Paris");
  const input = { ...PAST, handoffNote: "  Continue tomorrow  ", mcpOperationId: "op", mcpClientId: "client" };
  const first = await logPastTaskSession(actor, repository, context, input, { now: NOW });
  assert.equal(first.ok, true);
  const closed = repository.sessions.filter(row => row.endedAt !== null);
  assert.deepEqual(closed.map(row => [row.startedAt, row.endedAt, row.durationSeconds]), [
    ["2026-08-09T21:30:00.000Z", "2026-08-09T22:00:00.000Z", 1800],
    ["2026-08-09T22:00:00.000Z", "2026-08-09T23:30:00.000Z", 5400],
  ]);
  assert.equal(closed[0].handoffNote, "Continue tomorrow");
  assert.equal(repository.sessions[0].endedAt, null);
  repository.startableOverride = { eligible: false, reason: "Completed", taskTitle: "Task" };
  const retry = await logPastTaskSession(actor, repository, context, input, { now: NOW });
  assert.deepEqual(retry, first);
  assert.equal(repository.sessions.length, 3);
});

test("single-day logging derives duration and normalizes an empty handoff note", async () => {
  const repository = new FakeTimerRepository();
  const result = await logPastTaskSession(createAuthenticatedActor("user-timer"), repository, new FakeTimeContextRepo("UTC"), {
    ...PAST, handoffNote: "  ",
  }, { now: NOW });
  assert.equal(result.ok, true);
  assert.equal(repository.sessions.length, 1);
  assert.equal(repository.sessions[0].durationSeconds, 7200);
  assert.equal(repository.sessions[0].handoffNote, null);
});

test("retro-log and timing edits reject overlaps with closed or running sessions", async () => {
  const actor = createAuthenticatedActor("user-timer");
  const context = new FakeTimeContextRepo("UTC");

  for (const seeded of [
    { id: "closed-overlap", startedAt: "2026-08-09T22:00:00Z", endedAt: "2026-08-09T22:30:00Z" },
    { id: "running-overlap", startedAt: "2026-08-09T22:00:00Z", endedAt: null },
  ]) {
    const repository = new FakeTimerRepository();
    repository.seed(seeded);
    const result = await logPastTaskSession(actor, repository, context, { ...PAST }, { now: NOW });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "conflict");
    assert.equal(repository.sessions.length, 1, "overlap must write zero rows");
  }
});

test("adjacent sessions remain allowed under half-open intervals", async () => {
  const actor = createAuthenticatedActor("user-timer");
  const context = new FakeTimeContextRepo("UTC");
  const before = new FakeTimerRepository();
  before.seed({ id: "before", startedAt: "2026-08-09T20:30:00Z", endedAt: PAST.startedAt });
  assert.equal((await logPastTaskSession(actor, before, context, { ...PAST }, { now: NOW })).ok, true);
  const after = new FakeTimerRepository();
  after.seed({ id: "after", startedAt: PAST.endedAt, endedAt: "2026-08-10T00:30:00Z" });
  assert.equal((await logPastTaskSession(actor, after, context, { ...PAST }, { now: NOW })).ok, true);
});

test("editing a session excludes itself but rejects overlapping another session", async () => {
  const actor = createAuthenticatedActor("user-timer");
  const self = new FakeTimerRepository();
  self.seed({ id: "self", startedAt: PAST.startedAt, endedAt: PAST.endedAt });
  assert.equal((await updateTaskSessionTiming(actor, self, { sessionId: "self", ...PAST }, { now: NOW })).ok, true);

  const other = new FakeTimerRepository();
  other.seed({ id: "edited", startedAt: PAST.startedAt, endedAt: PAST.endedAt });
  other.seed({ id: "other", startedAt: "2026-08-09T22:30:00Z", endedAt: "2026-08-09T23:00:00Z" });
  const result = await updateTaskSessionTiming(actor, other, { sessionId: "edited", ...PAST }, { now: NOW });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "conflict");
  const unchanged = other.sessions.find((session) => session.id === "edited");
  assert.equal(unchanged?.startedAt, PAST.startedAt);
  assert.equal(unchanged?.endedAt, PAST.endedAt);
});

test("idempotent retro-log replay succeeds even though the stored segments overlap", async () => {
  const actor = createAuthenticatedActor("user-timer");
  const repository = new FakeTimerRepository();
  const context = new FakeTimeContextRepo("UTC");
  const input = { ...PAST, mcpOperationId: "op", mcpClientId: "client" };
  const first = await logPastTaskSession(actor, repository, context, input, { now: NOW });
  assert.equal(first.ok, true);
  const count = repository.sessions.length;
  const replay = await logPastTaskSession(actor, repository, context, input, { now: NOW });
  assert.deepEqual(replay, first);
  assert.equal(repository.sessions.length, count);
});

test("timing mutations reject invalid intervals and notes without any writes", async () => {  for (const patch of [
    { endedAt: "2026-08-10T12:01:01Z" },
    { endedAt: PAST.startedAt },
    { endedAt: "2026-08-09T20:00:00Z" },
    { startedAt: "2026-08-09T21:30:00" },
    { endedAt: "2026-08-09T23:30:00" },
    { startedAt: "2026-08-01T21:30:00Z" },
    { startedAt: "invalid" },
    { startedAt: "2026-02-30T10:00:00Z", endedAt: "2026-03-03T10:00:00Z" },
    { handoffNote: "x".repeat(1001) },
  ]) {
    const repository = new FakeTimerRepository();
    const actor = createAuthenticatedActor("user-timer");
    assert.equal((await logPastTaskSession(actor, repository, new FakeTimeContextRepo("UTC"), { ...PAST, ...patch }, { now: NOW })).ok, false);
    assert.equal((await updateTaskSessionTiming(actor, repository, { ...PAST, sessionId: "missing", ...patch }, { now: NOW })).ok, false);
    assert.equal(repository.sessions.length, 0);
  }
});

test("past logging rejects missing and ineligible tasks", async () => {
  for (const reason of ["Archived", "Completed", "Canceled"]) {
    const repository = new FakeTimerRepository();
    repository.startableOverride = { eligible: false, reason, taskTitle: "Task" };
    const result = await logPastTaskSession(createAuthenticatedActor("user-timer"), repository, new FakeTimeContextRepo(), PAST, { now: NOW });
    assert.equal(result.ok, false);
    assert.equal(repository.sessions.length, 0);
  }
  const result = await logPastTaskSession(createAuthenticatedActor("user-timer"), new FakeTimerRepository(), new FakeTimeContextRepo(), { ...PAST, taskId: "missing" }, { now: NOW });
  assert.equal(result.ok, false);
});

test("completed timing edits derive duration, preserve omitted notes, and reject open or foreign sessions", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  repository.seed({ id: "closed", endedAt: "2026-08-10T09:00:00Z", handoffNote: "original" });
  repository.seed({ id: "running" });
  const input = { sessionId: "closed", startedAt: PAST.startedAt, endedAt: PAST.endedAt };
  const updated = await updateTaskSessionTiming(actor, repository, input, { now: NOW });
  assert.equal(updated.ok, true);
  if (updated.ok) { assert.equal(updated.data.durationSeconds, 7200); assert.equal(updated.data.handoffNote, "original"); }
  const note = await updateTaskSessionTiming(actor, repository, { ...input, handoffNote: " fixed " }, { now: NOW });
  assert.equal(note.ok && note.data.handoffNote, "fixed");
  const cleared = await updateTaskSessionTiming(actor, repository, { ...input, handoffNote: null }, { now: NOW });
  assert.equal(cleared.ok && cleared.data.handoffNote, null);
  const before = structuredClone(repository.sessions);
  assert.equal((await updateTaskSessionTiming(actor, repository, { ...input, sessionId: "running" }, { now: NOW })).ok, false);
  assert.equal((await updateTaskSessionTiming(createAuthenticatedActor("other"), repository, input, { now: NOW })).ok, false);
  assert.deepEqual(repository.sessions, before);
});

test("stop captures handoff atomically and replay cannot overwrite the winner's note", async () => {
  const repository = new FakeTimerRepository();
  repository.seed({ id: "running" });
  const actor = createAuthenticatedActor("user-timer");
  assert.equal((await stopTaskSession(actor, repository, { sessionId: "running", handoffNote: " next " }, { now: NOW })).ok, true);
  assert.equal(repository.sessions[0].handoffNote, "next");
  await stopTaskSession(actor, repository, { sessionId: "running", handoffNote: "different" }, { now: NOW });
  assert.equal(repository.sessions[0].handoffNote, "next");
});

test("stop honors explicit endedAt, clamps future skew to now, and preserves omitted behavior", async () => {
  const actor = createAuthenticatedActor("user-timer");

  const explicitRepo = new FakeTimerRepository();
  explicitRepo.seed({ id: "explicit", startedAt: "2026-08-10T08:00:00.000Z" });
  const explicit = await stopTaskSession(
    actor,
    explicitRepo,
    { sessionId: "explicit", endedAt: "2026-08-10T10:30:00+00:00" },
    { now: NOW },
  );
  assert.equal(explicit.ok, true);
  assert.deepEqual(explicitRepo.finalized, [
    { sessionId: "explicit", endedAtIso: "2026-08-10T10:30:00.000Z", durationSeconds: 9000 },
  ]);
  assert.equal(explicitRepo.sessions[0]?.endedAt, "2026-08-10T10:30:00.000Z");
  assert.equal(explicitRepo.sessions[0]?.durationSeconds, 9000);

  const skewRepo = new FakeTimerRepository();
  skewRepo.seed({ id: "skew", startedAt: "2026-08-10T08:00:00.000Z" });
  const skew = await stopTaskSession(
    actor,
    skewRepo,
    { sessionId: "skew", endedAt: "2026-08-10T12:00:45.000Z" },
    { now: NOW },
  );
  assert.equal(skew.ok, true);
  assert.equal(skewRepo.sessions[0]?.endedAt, NOW.toISOString());
  assert.equal(skewRepo.sessions[0]?.durationSeconds, 4 * 3600);

  const omittedRepo = new FakeTimerRepository();
  omittedRepo.seed({ id: "omitted", startedAt: "2026-08-10T08:00:00.000Z" });
  const omitted = await stopTaskSession(actor, omittedRepo, { sessionId: "omitted" }, { now: NOW });
  assert.equal(omitted.ok, true);
  assert.equal(omittedRepo.sessions[0]?.endedAt, NOW.toISOString());
  assert.equal(omittedRepo.sessions[0]?.durationSeconds, 4 * 3600);
});

test("stop rejects invalid, too-future, and non-later endedAt values without writing", async () => {
  const actor = createAuthenticatedActor("user-timer");
  for (const endedAt of [
    "2026-08-10T10:00:00",
    "2026-02-30T10:00:00Z",
    "not-a-time",
    "2026-08-10T12:01:01.000Z",
    "2026-08-10T08:00:00.000Z",
    "2026-08-10T07:59:59.000Z",
  ]) {
    const repository = new FakeTimerRepository();
    repository.seed({ id: "open", startedAt: "2026-08-10T08:00:00.000Z" });
    const result = await stopTaskSession(
      actor,
      repository,
      { sessionId: "open", endedAt },
      { now: NOW },
    );
    assert.equal(result.ok, false, endedAt);
    assert.equal(repository.finalized.length, 0, endedAt);
    assert.equal(repository.sessions[0]?.endedAt, null, endedAt);
  }
});

test("an already stopped session stays an idempotent success regardless of endedAt", async () => {
  const repository = new FakeTimerRepository();
  repository.seed({
    id: "done",
    startedAt: "2026-08-10T08:00:00.000Z",
    endedAt: "2026-08-10T09:00:00.000Z",
    durationSeconds: 3600,
  });
  const actor = createAuthenticatedActor("user-timer");
  for (const endedAt of ["not-a-time", "2026-08-10T07:00:00.000Z", "2026-08-10T13:00:00.000Z"]) {
    const result = await stopTaskSession(
      actor,
      repository,
      { sessionId: "done", endedAt },
      { now: NOW },
    );
    assert.equal(result.ok, true, endedAt);
    if (result.ok) {
      assert.deepEqual(result.data, {
        status: "already_stopped",
        sessionId: "done",
        taskId: "task-1",
      });
    }
  }
  assert.equal(repository.finalized.length, 0);
  assert.equal(repository.sessions[0]?.endedAt, "2026-08-10T09:00:00.000Z");
  assert.equal(repository.sessions[0]?.durationSeconds, 3600);
});

test("start accepts a strict backdated startedAt and persists it", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  const result = await startTaskSession(
    actor,
    repository,
    { taskId: "task-1", startedAt: "2026-08-10T10:00:00+00:00" },
    { now: NOW },
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.data.startedAt, "2026-08-10T10:00:00.000Z");
  assert.equal(result.data.elapsedLabel, "2h 0m 0s");
  assert.equal(repository.sessions[0]?.startedAt, "2026-08-10T10:00:00.000Z");
});

test("start clamps near-future startedAt to now and allows exactly 12 hours in the past", async () => {
  const actor = createAuthenticatedActor("user-timer");
  const skewRepo = new FakeTimerRepository();
  const skew = await startTaskSession(
    actor,
    skewRepo,
    { taskId: "task-1", startedAt: "2026-08-10T12:00:45.000Z" },
    { now: NOW },
  );
  assert.equal(skew.ok, true);
  assert.equal(skewRepo.sessions[0]?.startedAt, NOW.toISOString());

  const edgeRepo = new FakeTimerRepository();
  const edge = await startTaskSession(
    actor,
    edgeRepo,
    { taskId: "task-1", startedAt: "2026-08-10T00:00:00.000Z" },
    { now: NOW },
  );
  assert.equal(edge.ok, true);
  if (edge.ok) assert.equal(edge.data.elapsedLabel, "12h 0m 0s");
  assert.equal(edgeRepo.sessions[0]?.startedAt, "2026-08-10T00:00:00.000Z");
});

test("start rejects invalid, too-future, and too-old startedAt values without writing", async () => {
  const actor = createAuthenticatedActor("user-timer");
  for (const startedAt of [
    "2026-08-10T10:00:00",
    "2026-02-30T10:00:00Z",
    "invalid",
    "2026-08-10T12:01:01.000Z",
    "2026-08-09T23:59:59.000Z",
  ]) {
    const repository = new FakeTimerRepository();
    const result = await startTaskSession(
      actor,
      repository,
      { taskId: "task-1", startedAt },
      { now: NOW },
    );
    assert.equal(result.ok, false, startedAt);
    assert.equal(repository.sessions.length, 0, startedAt);
  }
});

test("backdated start rejects overlap with closed or running sessions and allows adjacency", async () => {
  const actor = createAuthenticatedActor("user-timer");

  const closedRepo = new FakeTimerRepository();
  closedRepo.seed({
    id: "closed",
    startedAt: "2026-08-10T09:00:00.000Z",
    endedAt: "2026-08-10T10:30:00.000Z",
  });
  const closed = await startTaskSession(
    actor,
    closedRepo,
    { taskId: "task-1", startedAt: "2026-08-10T10:00:00.000Z" },
    { now: NOW },
  );
  assert.equal(closed.ok, false);
  if (!closed.ok) assert.equal(closed.errorMessage, TIMER_SESSION_OVERLAP_MESSAGE);
  assert.equal(closedRepo.sessions.length, 1);

  const runningRepo = new FakeTimerRepository();
  runningRepo.seed({ id: "running", startedAt: "2026-08-10T09:00:00.000Z" });
  const running = await startTaskSession(
    actor,
    runningRepo,
    { taskId: "task-1", startedAt: "2026-08-10T10:00:00.000Z" },
    { now: NOW },
  );
  assert.equal(running.ok, false);
  if (!running.ok) assert.equal(running.errorMessage, TIMER_SESSION_OVERLAP_MESSAGE);
  assert.equal(runningRepo.sessions.length, 1);

  const adjacentRepo = new FakeTimerRepository();
  adjacentRepo.seed({
    id: "adjacent",
    startedAt: "2026-08-10T08:00:00.000Z",
    endedAt: "2026-08-10T10:00:00.000Z",
  });
  const adjacent = await startTaskSession(
    actor,
    adjacentRepo,
    { taskId: "task-1", startedAt: "2026-08-10T10:00:00.000Z" },
    { now: NOW },
  );
  assert.equal(adjacent.ok, true);
  assert.equal(adjacentRepo.sessions.length, 2);
});

test("a backdated switch is rejected before stopping the active session", async () => {
  const repository = new FakeTimerRepository();
  repository.seed({ id: "previous" });
  const actor = createAuthenticatedActor("user-timer");
  const result = await startTaskSession(
    actor,
    repository,
    {
      taskId: "task-1",
      startedAt: "2026-08-10T10:00:00.000Z",
      switchFromSessionId: "previous",
    },
    { now: NOW },
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.errorMessage, TIMER_BACKDATED_SWITCH_MESSAGE);
  assert.equal(repository.finalized.length, 0);
  assert.equal(repository.sessions.length, 1);
  assert.equal(repository.sessions[0]?.endedAt, null);
});

test("MCP operation replay runs before backdated start validation", async () => {
  const repository = new FakeTimerRepository();
  const actor = createAuthenticatedActor("user-timer");
  const identity = { mcpOperationId: "op-backdated", mcpClientId: "client-a" };
  const first = await startTaskSession(
    actor,
    repository,
    { taskId: "task-1", startedAt: "2026-08-10T10:00:00.000Z", ...identity },
    { now: NOW },
  );
  assert.equal(first.ok, true);
  repository.startableOverride = {
    eligible: false,
    reason: "This task is archived.",
    taskTitle: "Archived",
  };
  const replay = await startTaskSession(
    actor,
    repository,
    { taskId: "task-1", startedAt: "not-a-time", ...identity },
    { now: new Date("2026-08-10T12:30:00Z") },
  );
  assert.equal(replay.ok, true);
  if (first.ok && replay.ok) assert.equal(replay.data.sessionId, first.data.sessionId);
  assert.equal(repository.sessions.length, 1);
});

test("listTimerSessions validates the window before querying", async () => {
  const actor = createAuthenticatedActor("user-timer");
  const repository = new FakeTimerRepository();
  for (const [from, to] of [
    [undefined, "2026-08-11T00:00:00Z"],
    ["2026-08-10T00:00:00", "2026-08-11T00:00:00Z"],
    ["2026-08-10T00:00:00Z", "2026-08-10T00:00:00Z"],
    ["2026-08-10T00:00:00Z", "2026-08-09T23:59:59Z"],
    ["2026-08-10T00:00:00Z", "2026-09-10T00:00:01Z"],
  ]) {
    const result = await listTimerSessions(actor, repository, { from, to });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "validation");
  }
  assert.equal(repository.listSessionsCalls, 0);
});

test("listTimerSessions returns half-open overlaps including running sessions oldest first", async () => {
  const actor = createAuthenticatedActor("user-timer");
  const repository = new FakeTimerRepository();
  repository.seed({
    id: "running",
    startedAt: "2026-08-10T11:00:00.000Z",
    endedAt: null,
    taskTitle: "Running task",
  });
  repository.seed({
    id: "closed",
    startedAt: "2026-08-10T09:00:00.000Z",
    endedAt: "2026-08-10T10:00:00.000Z",
    durationSeconds: 3600,
    taskTitle: "Closed task",
  });
  repository.seed({
    id: "boundary",
    startedAt: "2026-08-10T08:00:00.000Z",
    endedAt: "2026-08-10T09:00:00.000Z",
    durationSeconds: 3600,
  });
  repository.seed({
    id: "foreign",
    startedAt: "2026-08-10T09:30:00.000Z",
    endedAt: "2026-08-10T10:00:00.000Z",
    durationSeconds: 1800,
  }, "other-owner");

  const result = await listTimerSessions(actor, repository, {
    from: "2026-08-10T09:00:00.000Z",
    to: "2026-08-11T09:00:00.000Z",
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.data, [
    {
      id: "closed",
      taskId: "task-1",
      taskTitle: "Closed task",
      projectName: null,
      startedAt: "2026-08-10T09:00:00.000Z",
      endedAt: "2026-08-10T10:00:00.000Z",
    },
    {
      id: "running",
      taskId: "task-1",
      taskTitle: "Running task",
      projectName: null,
      startedAt: "2026-08-10T11:00:00.000Z",
      endedAt: null,
    },
  ]);
  assert.equal(repository.listSessionsCalls, 1);
});
