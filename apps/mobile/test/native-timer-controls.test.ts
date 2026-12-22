import assert from "node:assert/strict";
import test from "node:test";

import { toTimerStopEventHandler } from "../modules/ega-timer-notification/events";
import { createHeadlessStopTask } from "../modules/ega-timer-notification/headlessStopTask";

test("the stop listener receives sessionId and pressedAtMs and accepts one-argument listeners", () => {
  const twoArgumentCalls: Array<{ sessionId: string; pressedAtMs: number | undefined }> = [];
  const twoArgumentHandler = toTimerStopEventHandler((sessionId, pressedAtMs) => {
    twoArgumentCalls.push({ sessionId, pressedAtMs });
  });
  twoArgumentHandler({ sessionId: "session-1", pressedAtMs: 1_700_000_000_000 });
  twoArgumentHandler({ sessionId: "session-2" });
  assert.deepEqual(twoArgumentCalls, [
    { sessionId: "session-1", pressedAtMs: 1_700_000_000_000 },
    { sessionId: "session-2", pressedAtMs: undefined },
  ]);

  const oneArgumentCalls: string[] = [];
  const oneArgumentHandler = toTimerStopEventHandler((sessionId) => {
    oneArgumentCalls.push(sessionId);
  });
  oneArgumentHandler({ sessionId: "session-3", pressedAtMs: 42 });
  assert.deepEqual(oneArgumentCalls, ["session-3"]);
});

test("the headless stop task calls stop with pressedAtMs, then sync", async () => {
  const calls: string[] = [];
  const task = createHeadlessStopTask({
    stop: async (sessionId, pressedAtMs) => {
      calls.push(`stop:${sessionId}:${pressedAtMs}`);
    },
    sync: async () => {
      calls.push("sync");
    },
  });

  await task({ sessionId: "session-1", pressedAtMs: 1_700_000_000_000 });
  assert.deepEqual(calls, ["stop:session-1:1700000000000", "sync"]);
});

test("the headless stop task keeps syncing and never throws when dependencies fail", async () => {
  const calls: string[] = [];
  const task = createHeadlessStopTask({
    stop: async () => {
      calls.push("stop");
      throw new Error("offline");
    },
    sync: async () => {
      calls.push("sync");
      throw new Error("sync failed");
    },
  });

  await assert.doesNotReject(task({ sessionId: "session-1", pressedAtMs: 5 }));
  assert.deepEqual(calls, ["stop", "sync"]);
});

test("the headless stop task ignores invalid payloads", async () => {
  const calls: string[] = [];
  const task = createHeadlessStopTask({
    stop: async () => {
      calls.push("stop");
    },
    sync: async () => {
      calls.push("sync");
    },
  });

  await task(null);
  await task({});
  await task({ sessionId: "   " });
  assert.deepEqual(calls, []);

  await task({ sessionId: "session-9", pressedAtMs: "not-a-number" });
  assert.deepEqual(calls, ["stop", "sync"]);
});
