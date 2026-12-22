import assert from "node:assert/strict";
import test from "node:test";

import type {
  TimerSessionItem,
  TimerWorkspaceState,
} from "@ega/contracts/mobile";

import {
  CONTINUE_LOOKBACK_MS,
  createContinueLastTask,
  pickMostRecentSession,
} from "../src/features/timer/continueLastTask";

function workspace(active: boolean): TimerWorkspaceState {
  return {
    activeSession: active
      ? {
          sessionId: "session-active",
          taskId: "task-active",
          startedAt: "2026-12-07T11:00:00.000Z",
          elapsedLabel: "1h",
          taskTitle: "Current",
        }
      : null,
    summary: {
      trackedTodaySeconds: 0,
      trackedTodayLabel: "0m",
      trackedTotalSeconds: 0,
      trackedTotalLabel: "0m",
      sessionsTodayCount: 0,
      longestSessionSeconds: 0,
      longestSessionLabel: "0m",
      longestSessionTaskTitle: null,
    },
  };
}

function session(
  id: string,
  taskId: string,
  startedAt: string,
  endedAt: string | null,
): TimerSessionItem {
  return {
    id,
    taskId,
    taskTitle: `Task ${taskId}`,
    projectName: "EGA",
    startedAt,
    endedAt,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

test("continueLastTask leaves a running timer alone", async () => {
  const continueTask = createContinueLastTask({
    now: () => Date.parse("2026-12-07T12:00:00.000Z"),
    loadWorkspace: async () => workspace(true),
    loadSessions: async () => assert.fail("must not load sessions with an active timer"),
    startTask: async () => assert.fail("must not start a second timer"),
  });

  assert.equal(await continueTask(), true);
});

test("continueLastTask starts the most recent session's task from the last 7 days", async () => {
  const nowMs = Date.parse("2026-12-07T12:00:00.000Z");
  const calls: string[] = [];
  const continueTask = createContinueLastTask({
    now: () => nowMs,
    loadWorkspace: async () => workspace(false),
    loadSessions: async (fromIso, toIso) => {
      calls.push(`${fromIso}|${toIso}`);
      return {
        sessions: [
          session("s1", "task-old", "2026-12-05T09:00:00.000Z", "2026-12-05T10:00:00.000Z"),
          session("s2", "task-new", "2026-12-06T09:00:00.000Z", "2026-12-06T11:00:00.000Z"),
        ],
      };
    },
    startTask: async (taskId) => {
      calls.push(`start:${taskId}`);
    },
  });

  assert.equal(await continueTask(), true);
  assert.deepEqual(calls, [
    `${new Date(nowMs - CONTINUE_LOOKBACK_MS).toISOString()}|${new Date(nowMs).toISOString()}`,
    "start:task-new",
  ]);
});

test("continueLastTask returns false when there is no recent session", async () => {
  const continueTask = createContinueLastTask({
    now: () => Date.parse("2026-12-07T12:00:00.000Z"),
    loadWorkspace: async () => workspace(false),
    loadSessions: async () => ({ sessions: [] }),
    startTask: async () => assert.fail("must not start without a session"),
  });

  assert.equal(await continueTask(), false);
});

test("continueLastTask returns false when the start or workspace request fails", async () => {
  const startFails = createContinueLastTask({
    now: () => Date.parse("2026-12-07T12:00:00.000Z"),
    loadWorkspace: async () => workspace(false),
    loadSessions: async () => ({
      sessions: [session("s1", "task-1", "2026-12-06T09:00:00.000Z", "2026-12-06T10:00:00.000Z")],
    }),
    startTask: async () => {
      throw new Error("offline");
    },
  });
  assert.equal(await startFails(), false);

  const workspaceFails = createContinueLastTask({
    now: () => Date.parse("2026-12-07T12:00:00.000Z"),
    loadWorkspace: async () => {
      throw new Error("offline");
    },
    loadSessions: async () => assert.fail("must not load sessions when workspace fails"),
    startTask: async () => assert.fail("must not start when workspace fails"),
  });
  assert.equal(await workspaceFails(), false);
});

test("overlapping continueLastTask calls share one timer start", async () => {
  const gate = deferred<TimerWorkspaceState>();
  let workspaceCalls = 0;
  let starts = 0;
  const continueTask = createContinueLastTask({
    now: () => Date.parse("2026-12-07T12:00:00.000Z"),
    loadWorkspace: async () => {
      workspaceCalls += 1;
      return gate.promise;
    },
    loadSessions: async () => ({
      sessions: [session("s1", "task-1", "2026-12-06T09:00:00.000Z", "2026-12-06T10:00:00.000Z")],
    }),
    startTask: async () => {
      starts += 1;
    },
  });

  const first = continueTask();
  const second = continueTask();
  assert.equal(first, second);
  assert.equal(workspaceCalls, 1);

  gate.resolve(workspace(false));
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(starts, 1);
});

test("pickMostRecentSession uses the latest ended or started instant", () => {
  const picked = pickMostRecentSession([
    session("old", "task-old", "2026-12-05T09:00:00.000Z", "2026-12-05T10:00:00.000Z"),
    session("running", "task-running", "2026-12-07T10:00:00.000Z", null),
    session("invalid", "task-invalid", "not-a-date", null),
  ]);
  assert.equal(picked?.id, "running");
  assert.equal(pickMostRecentSession([]), null);
});
