import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";

import { syncTracking } from "./trackingSync";

export const BACKGROUND_SYNC_TASK_NAME = "ega-tracking-background-sync";
export const BACKGROUND_SYNC_MINIMUM_INTERVAL_MINUTES = 15;

// Must be defined at module scope: Android can launch the JS bundle headless
// with no mounted UI to run this task.
TaskManager.defineTask(BACKGROUND_SYNC_TASK_NAME, async () => {
  try {
    await syncTracking();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

let tail: Promise<void> = Promise.resolve();

/** Serialize native calls so a sign-out cannot race an in-flight register. */
function enqueue(work: () => Promise<void>): Promise<void> {
  const run = tail.then(work, work).catch(() => {});
  tail = run;
  return run;
}

/** Idempotent registration called after sign-in. */
export function registerSyncTask(): Promise<void> {
  return enqueue(async () => {
    try {
      await BackgroundTask.registerTaskAsync(BACKGROUND_SYNC_TASK_NAME, {
        minimumInterval: BACKGROUND_SYNC_MINIMUM_INTERVAL_MINUTES,
      });
    } catch {
      // Unavailable in Expo Go/web or restricted: safe no-op.
    }
  });
}

/** Called on sign-out; safe on platforms without background task support. */
export function unregisterSyncTask(): Promise<void> {
  return enqueue(async () => {
    try {
      await BackgroundTask.unregisterTaskAsync(BACKGROUND_SYNC_TASK_NAME);
    } catch {
      // Unavailable in Expo Go/web or already unregistered: safe no-op.
    }
  });
}
