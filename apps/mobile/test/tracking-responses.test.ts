import assert from "node:assert/strict";
import test from "node:test";

import {
  handleTrackingNotificationResponse,
  type TrackingNotificationResponse,
  type TrackingResponseDependencies,
} from "../src/features/notifications/trackingResponseHandler";
import {
  TRACKING_ACTION_CONTINUE,
  TRACKING_ACTION_NOT_TODAY,
} from "../src/features/notifications/channels";

function response(
  data: Record<string, unknown>,
  actionIdentifier = "expo.modules.notifications.actions.DEFAULT",
): TrackingNotificationResponse {
  return {
    actionIdentifier,
    notification: {
      date: 1000,
      request: {
        identifier: "ega-test",
        content: { data },
      },
    },
  };
}

function dependencies(calls: string[]): TrackingResponseDependencies {
  return {
    navigateTimer: () => calls.push("timer"),
    navigateTasks: () => calls.push("tasks"),
    continueLastTask: async () => {
      calls.push("continue");
      return true;
    },
    muteToday: async () => {
      calls.push("mute");
    },
    syncTracking: async () => {
      calls.push("sync");
    },
  };
}

test("a task reminder tap opens the Tasks tab", async () => {
  const calls: string[] = [];
  await handleTrackingNotificationResponse(
    response({ kind: "task-reminder", taskId: "task-1", reminderId: "r-1" }),
    dependencies(calls),
  );
  assert.deepEqual(calls, ["tasks"]);
});

test("a nudge body tap opens the Timer tab", async () => {
  const calls: string[] = [];
  await handleTrackingNotificationResponse(
    response({ kind: "tracking", nudge: "long_session" }),
    dependencies(calls),
  );
  assert.deepEqual(calls, ["timer"]);
});

test("Continue starts the last task before opening the Timer tab", async () => {
  const calls: string[] = [];
  await handleTrackingNotificationResponse(
    response({ kind: "tracking", nudge: "start_day" }, TRACKING_ACTION_CONTINUE),
    dependencies(calls),
  );
  assert.deepEqual(calls, ["continue", "timer"]);
});

test("Not today mutes today then replans notifications", async () => {
  const calls: string[] = [];
  await handleTrackingNotificationResponse(
    response({ kind: "tracking", nudge: "idle" }, TRACKING_ACTION_NOT_TODAY),
    dependencies(calls),
  );
  assert.deepEqual(calls, ["mute", "sync"]);
});

test("Continue on a notification without the action category just opens Timer", async () => {
  const calls: string[] = [];
  await handleTrackingNotificationResponse(
    response({ kind: "tracking", nudge: "long_session" }, TRACKING_ACTION_CONTINUE),
    dependencies(calls),
  );
  assert.deepEqual(calls, ["timer"]);
});

test("a failed Continue still opens Timer and unrelated notifications are ignored", async () => {
  const calls: string[] = [];
  const deps: TrackingResponseDependencies = {
    ...dependencies(calls),
    continueLastTask: async () => {
      calls.push("continue-failed");
      throw new Error("offline");
    },
  };
  await handleTrackingNotificationResponse(
    response({ kind: "tracking", nudge: "start_day" }, TRACKING_ACTION_CONTINUE),
    deps,
  );
  assert.deepEqual(calls, ["continue-failed", "timer"]);

  calls.length = 0;
  await handleTrackingNotificationResponse(response({ kind: "other" }), deps);
  assert.deepEqual(calls, []);
});
