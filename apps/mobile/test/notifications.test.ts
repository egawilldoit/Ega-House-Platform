import assert from "node:assert/strict";
import test from "node:test";

import type { TimerNotificationPayload } from "../modules/ega-timer-notification";
import { ACTIVE_TIMER_CHANNEL_ID } from "../src/features/notifications/channels";
import {
  buildTimerNotificationPayload,
  getDismissedSessionId,
  handleTimerStop,
  markNotificationDismissed,
  timerNotificationService,
} from "../src/features/notifications/timerNotificationService";
import { EgaApiError } from "../src/lib/api";

test("the active timer uses the silent v2 channel", () => {
  assert.equal(ACTIVE_TIMER_CHANNEL_ID, "ega_active_timer_v2");
});

test("timer payload is count-up and never repeats the task title in the body", () => {
  const state = { sessionId: "session-1", title: "Deep work", startedAtMs: 1_000 };

  assert.deepEqual(buildTimerNotificationPayload(state), {
    sessionId: "session-1",
    title: "Deep work",
    body: "Focus session",
    startedAtMs: 1_000,
  });
  assert.equal(
    buildTimerNotificationPayload({ ...state, projectName: "SAAS" }).body,
    "SAAS · Focus session",
  );
  assert.equal(
    buildTimerNotificationPayload(state, "Stop failed — tap to retry").body,
    "Stop failed — tap to retry",
  );
  assert.equal(
    buildTimerNotificationPayload({ ...state, projectName: "SAAS", stopFailed: true }).body,
    "Stop failed — tap to retry",
  );
});

test("swipe-away suppresses re-posting until a new session or an explicit dismiss", async () => {
  await timerNotificationService.dismiss();

  markNotificationDismissed("session-1");
  assert.equal(getDismissedSessionId(), "session-1");
  await timerNotificationService.show({ sessionId: "session-1", title: "t", startedAtMs: 0 });
  assert.equal(getDismissedSessionId(), "session-1", "same session stays suppressed");

  await timerNotificationService.show({ sessionId: "session-2", title: "t", startedAtMs: 0 });
  assert.equal(getDismissedSessionId(), null, "a new session clears the suppression");

  markNotificationDismissed("session-3");
  await timerNotificationService.dismiss();
  assert.equal(getDismissedSessionId(), null, "dismiss clears the suppression");
});

test("without the Android native module the service is a safe no-op", async () => {
  await timerNotificationService.show({ sessionId: "s", title: "t", startedAtMs: 0 });
  await timerNotificationService.update({ sessionId: "s", title: "t", startedAtMs: 0 });
  await timerNotificationService.dismiss();
});

test("a successful Stop dismisses, clears pending, and invalidates both caches", async () => {
  const calls: string[] = [];
  const stopped = await handleTimerStop("session-1", {
    stopSession: async () => {
      calls.push("stop");
    },
    dismiss: () => calls.push("dismiss"),
    update: () => assert.fail("must not update after success"),
    setPending: async () => assert.fail("must not persist after success"),
    clearPending: async () => {
      calls.push("clear-pending");
    },
    invalidate: async (key) => {
      calls.push(`invalidate:${key.join("/")}`);
    },
    currentState: () => null,
    now: () => 100,
  });

  assert.equal(stopped, true);
  assert.deepEqual(calls, ["stop", "dismiss", "clear-pending", "invalidate:timer", "invalidate:tasks"]);
});

test("a failed Stop persists pendingStop and never dismisses optimistically", async () => {
  const calls: string[] = [];
  const updates: TimerNotificationPayload[] = [];
  const stopped = await handleTimerStop("session-1", {
    stopSession: async () => {
      throw new Error("offline");
    },
    dismiss: () => assert.fail("must not dismiss on failure"),
    update: (payload) => {
      updates.push(payload);
      calls.push("update");
    },
    setPending: async (pending) => {
      calls.push(`pending:${pending.sessionId}:${pending.stoppedAtMs}`);
    },
    clearPending: async () => assert.fail("must not clear pending on failure"),
    invalidate: async () => assert.fail("must not invalidate on failure"),
    currentState: () => ({ sessionId: "session-1", title: "Deep work", startedAtMs: 1_000 }),
    now: () => 42,
  });

  assert.equal(stopped, false);
  assert.deepEqual(calls, ["pending:session-1:42", "update"]);
  assert.equal(updates[0]?.body, "Stop failed — tap to retry");
  assert.equal(updates[0]?.startedAtMs, 1_000);
});

test("Stop sends the original press time as endedAt", async () => {
  const stops: Array<{ sessionId: string; endedAt: string | undefined }> = [];
  const stopped = await handleTimerStop(
    "session-1",
    {
      stopSession: async (sessionId, endedAt) => {
        stops.push({ sessionId, endedAt });
      },
      dismiss: () => {},
      update: () => assert.fail("must not update after success"),
      setPending: async () => assert.fail("must not persist after success"),
      clearPending: async () => {},
      invalidate: async () => {},
      currentState: () => ({ sessionId: "session-1", title: "Deep work", startedAtMs: 1_000 }),
      now: () => 9_999,
    },
    5_000,
  );

  assert.equal(stopped, true);
  assert.deepEqual(stops, [
    { sessionId: "session-1", endedAt: new Date(5_000).toISOString() },
  ]);
});

test("Stop omits endedAt when the press time is not after the session start", async () => {
  const stops: Array<string | undefined> = [];
  const stopped = await handleTimerStop(
    "session-1",
    {
      stopSession: async (_sessionId, endedAt) => {
        stops.push(endedAt);
      },
      dismiss: () => {},
      update: () => assert.fail("must not update after success"),
      setPending: async () => assert.fail("must not persist after success"),
      clearPending: async () => {},
      invalidate: async () => {},
      currentState: () => ({ sessionId: "session-1", title: "Deep work", startedAtMs: 5_000 }),
      now: () => 9_999,
    },
    4_000,
  );

  assert.equal(stopped, true);
  assert.deepEqual(stops, [undefined]);
});

test("a failing retry keeps the earlier pending press time and never overwrites it", async () => {
  const stops: Array<string | undefined> = [];
  const pendingWrites: Array<{ sessionId: string; stoppedAtMs: number }> = [];
  const stopped = await handleTimerStop(
    "session-1",
    {
      stopSession: async (_sessionId, endedAt) => {
        stops.push(endedAt);
        throw new Error("offline");
      },
      dismiss: () => assert.fail("must not dismiss on failure"),
      update: () => {},
      setPending: async (pending) => {
        pendingWrites.push(pending);
      },
      clearPending: async () => assert.fail("must not clear pending on failure"),
      getPending: async () => ({ sessionId: "session-1", stoppedAtMs: 2_000 }),
      invalidate: async () => assert.fail("must not invalidate on failure"),
      currentState: () => ({ sessionId: "session-1", title: "Deep work", startedAtMs: 1_000 }),
      now: () => 9_000,
    },
    5_000,
  );

  assert.equal(stopped, false);
  assert.deepEqual(stops, [new Date(2_000).toISOString()]);
  assert.deepEqual(pendingWrites, [{ sessionId: "session-1", stoppedAtMs: 2_000 }]);
});

test("a 404 NOT_FOUND stop clears pending instead of retrying forever", async () => {
  const calls: string[] = [];
  const stopped = await handleTimerStop(
    "session-1",
    {
      stopSession: async () => {
        throw new EgaApiError({
          code: "NOT_FOUND",
          message: "That timer session is no longer running.",
          status: 404,
        });
      },
      dismiss: () => calls.push("dismiss"),
      update: () => assert.fail("must not update after the session is gone"),
      setPending: async () => assert.fail("must not persist a gone session"),
      clearPending: async () => {
        calls.push("clear");
      },
      invalidate: async (key) => {
        calls.push(`invalidate:${key.join("/")}`);
      },
      currentState: () => ({ sessionId: "session-1", title: "Deep work", startedAtMs: 1_000 }),
      now: () => 9_000,
    },
    5_000,
  );

  assert.equal(stopped, true);
  assert.deepEqual(calls, ["dismiss", "clear", "invalidate:timer", "invalidate:tasks"]);
});

test("a 400 VALIDATION on endedAt falls back to stopping without endedAt", async () => {
  const stops: Array<string | undefined> = [];
  const calls: string[] = [];
  const stopped = await handleTimerStop(
    "session-1",
    {
      stopSession: async (_sessionId, endedAt) => {
        stops.push(endedAt);
        if (endedAt !== undefined) {
          throw new EgaApiError({
            code: "VALIDATION",
            message: "End time must be after start time.",
            status: 400,
          });
        }
      },
      dismiss: () => calls.push("dismiss"),
      update: () => assert.fail("must not update after success"),
      setPending: async () => assert.fail("must not persist after success"),
      clearPending: async () => { calls.push("clear"); },
      invalidate: async (key) => { calls.push(`invalidate:${key.join("/")}`); },
      currentState: () => ({ sessionId: "session-1", title: "Deep work", startedAtMs: 1_000 }),
      now: () => 9_000,
    },
    5_000,
  );

  assert.equal(stopped, true);
  assert.deepEqual(stops, [new Date(5_000).toISOString(), undefined]);
  assert.deepEqual(calls, ["dismiss", "clear", "invalidate:timer", "invalidate:tasks"]);
});
