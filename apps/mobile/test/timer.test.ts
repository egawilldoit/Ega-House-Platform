import assert from "node:assert/strict";
import test from "node:test";

import type { TimerWorkspaceState } from "@ega/contracts/mobile";

import { resolveTimerTaskAction } from "../src/features/timer/actions";
import { computeElapsedMs, formatElapsed } from "../src/features/timer/elapsed";
import { reconcileTimerWorkspace } from "../src/features/timer/reconcile";
import { EgaApiError } from "../src/lib/api";

function workspace(active: boolean): TimerWorkspaceState {
  return {
    activeSession: active
      ? {
          sessionId: "session-1",
          taskId: "task-1",
          startedAt: "2026-12-07T10:00:00.000Z",
          elapsedLabel: "1m",
          taskTitle: "Write plan",
        }
      : null,
    summary: {
      trackedTodaySeconds: 60,
      trackedTodayLabel: "1m",
      trackedTotalSeconds: 60,
      trackedTotalLabel: "1m",
      sessionsTodayCount: 1,
      longestSessionSeconds: 60,
      longestSessionLabel: "1m",
      longestSessionTaskTitle: "Write plan",
    },
  };
}

test("elapsed time is clamped for clock skew", () => {
  assert.equal(computeElapsedMs("2026-12-07T10:00:00.000Z", Date.parse("2026-12-07T10:00:30.000Z")), 30_000);
  assert.equal(computeElapsedMs(1_000, 500), 0);
  assert.equal(computeElapsedMs("not-a-date", 500), 0);
});

test("elapsed formatting switches to hours and pads digits", () => {
  assert.equal(formatElapsed(0), "00:00");
  assert.equal(formatElapsed(65_000), "01:05");
  assert.equal(formatElapsed(3_661_000), "01:01:01");
  assert.equal(formatElapsed(-5_000), "00:00");
});

test("a foreground fetch with an active session shows the chronometer notification", async () => {
  const shown: Array<{ sessionId: string; startedAtMs: number }> = [];
  const outcome = await reconcileTimerWorkspace(workspace(true), {
    getPendingStop: async () => null,
    stopSession: async () => {},
    clearPendingStop: async () => {},
    showNotification: (state) => shown.push(state),
    dismissNotification: () => assert.fail("must not dismiss an active timer"),
  });

  assert.equal(outcome, "shown");
  assert.deepEqual(shown, [
    { sessionId: "session-1", title: "Write plan", startedAtMs: Date.parse("2026-12-07T10:00:00.000Z") },
  ]);
});

test("a foreground fetch after the web timer stopped dismisses the notification", async () => {
  let dismissed = 0;
  const outcome = await reconcileTimerWorkspace(workspace(false), {
    getPendingStop: async () => null,
    stopSession: async () => {},
    clearPendingStop: async () => {},
    showNotification: () => assert.fail("must not show without an active session"),
    dismissNotification: () => {
      dismissed += 1;
    },
  });

  assert.equal(outcome, "dismissed");
  assert.equal(dismissed, 1);
});

test("a failed pending stop keeps the marker and the notification", async () => {
  let cleared = 0;
  let dismissed = 0;
  const outcome = await reconcileTimerWorkspace(workspace(true), {
    getPendingStop: async () => ({ sessionId: "session-1", stoppedAtMs: 123 }),
    stopSession: async () => {
      throw new Error("offline");
    },
    clearPendingStop: async () => {
      cleared += 1;
    },
    showNotification: () => {},
    dismissNotification: () => {
      dismissed += 1;
    },
  });

  assert.equal(outcome, "pending-failed");
  assert.equal(cleared, 0);
  assert.equal(dismissed, 0);
});

test("starting a task with an active timer resolves to switch, not start", () => {
  assert.deepEqual(resolveTimerTaskAction("task-2", "session-1"), {
    kind: "switch",
    input: { taskId: "task-2", sessionId: "session-1" },
  });
  assert.deepEqual(resolveTimerTaskAction("task-2", null), { kind: "start", taskId: "task-2" });
});

test("a pending stop for the still-cached active session dismisses without re-posting", async () => {
  let dismissed = 0;
  let shown = 0;
  const outcome = await reconcileTimerWorkspace(workspace(true), {
    getPendingStop: async () => ({ sessionId: "session-1", stoppedAtMs: 123 }),
    stopSession: async () => {},
    clearPendingStop: async () => {},
    showNotification: () => {
      shown += 1;
    },
    dismissNotification: () => {
      dismissed += 1;
    },
  });

  assert.equal(outcome, "dismissed");
  assert.equal(dismissed, 1);
  assert.equal(shown, 0);
});

test("a failed pending stop keeps the retry body instead of a normal chronometer body", async () => {
  const shown: Array<{ sessionId: string; stopFailed?: boolean }> = [];
  const outcome = await reconcileTimerWorkspace(workspace(true), {
    getPendingStop: async () => ({ sessionId: "session-1", stoppedAtMs: 123 }),
    stopSession: async () => {
      throw new Error("offline");
    },
    clearPendingStop: async () => {},
    showNotification: (state) => shown.push(state),
    dismissNotification: () => assert.fail("must not dismiss while a stop is pending"),
  });

  assert.equal(outcome, "pending-failed");
  assert.equal(shown.length, 1);
  assert.equal(shown[0]?.stopFailed, true);
});

test("a failed pending stop for an older session does not flag the new session", async () => {
  const shown: Array<{ sessionId: string; stopFailed?: boolean }> = [];
  await reconcileTimerWorkspace(workspace(true), {
    getPendingStop: async () => ({ sessionId: "session-old", stoppedAtMs: 123 }),
    stopSession: async () => {
      throw new Error("offline");
    },
    clearPendingStop: async () => {},
    showNotification: (state) => shown.push(state),
    dismissNotification: () => assert.fail("must not dismiss"),
  });

  assert.equal(shown.length, 1);
  assert.equal(shown[0]?.sessionId, "session-1");
  assert.equal(shown[0]?.stopFailed, undefined);
});

test("a successful pending stop clears the marker before reconciling", async () => {
  const order: string[] = [];
  const outcome = await reconcileTimerWorkspace(workspace(false), {
    getPendingStop: async () => ({ sessionId: "session-1", stoppedAtMs: 123 }),
    stopSession: async () => {
      order.push("stop");
    },
    clearPendingStop: async () => {
      order.push("clear");
    },
    showNotification: () => assert.fail("stopped workspace is empty"),
    dismissNotification: () => order.push("dismiss"),
  });

  assert.equal(outcome, "dismissed");
  assert.deepEqual(order, ["stop", "clear", "dismiss"]);
});

test("a pending stop retry passes the original press time", async () => {
  const stops: Array<{ sessionId: string; stoppedAtMs: number | undefined }> = [];
  const outcome = await reconcileTimerWorkspace(workspace(false), {
    getPendingStop: async () => ({ sessionId: "session-1", stoppedAtMs: 12_345 }),
    stopSession: async (sessionId, stoppedAtMs) => {
      stops.push({ sessionId, stoppedAtMs });
    },
    clearPendingStop: async () => {},
    showNotification: () => assert.fail("stopped workspace is empty"),
    dismissNotification: () => {},
  });

  assert.equal(outcome, "dismissed");
  assert.deepEqual(stops, [{ sessionId: "session-1", stoppedAtMs: 12_345 }]);
});

test("a pending stop whose session is gone (404) clears instead of retrying forever", async () => {
  let cleared = 0;
  let dismissed = 0;
  const outcome = await reconcileTimerWorkspace(workspace(true), {
    getPendingStop: async () => ({ sessionId: "session-1", stoppedAtMs: 123 }),
    stopSession: async () => {
      throw new EgaApiError({
        code: "NOT_FOUND",
        message: "That timer session is no longer running.",
        status: 404,
      });
    },
    clearPendingStop: async () => {
      cleared += 1;
    },
    showNotification: () => assert.fail("must not show after the session is gone"),
    dismissNotification: () => {
      dismissed += 1;
    },
  });

  assert.equal(outcome, "dismissed");
  assert.equal(cleared, 1);
  assert.equal(dismissed, 1);
});
