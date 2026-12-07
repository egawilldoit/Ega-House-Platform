import assert from "node:assert/strict";
import test from "node:test";

import type { TimerNotificationPayload } from "../modules/ega-timer-notification";
import {
  buildTimerNotificationPayload,
  handleTimerStop,
  timerNotificationService,
} from "../src/features/notifications/timerNotificationService";

test("timer payload is count-up and shapes the body", () => {
  const state = { sessionId: "session-1", title: "Deep work", startedAtMs: 1_000 };

  assert.deepEqual(buildTimerNotificationPayload(state), {
    sessionId: "session-1",
    title: "Deep work",
    body: "Deep work is running",
    startedAtMs: 1_000,
  });
  assert.equal(
    buildTimerNotificationPayload(state, "Stop failed — tap to retry").body,
    "Stop failed — tap to retry",
  );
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
