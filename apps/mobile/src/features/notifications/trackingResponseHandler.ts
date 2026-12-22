import {
  TRACKING_ACTION_CONTINUE,
  TRACKING_ACTION_NOT_TODAY,
} from "./channels";

export type TrackingNotificationResponse = {
  actionIdentifier: string;
  notification: {
    date?: number;
    request: {
      identifier?: string;
      content: {
        data?: Record<string, unknown>;
      };
    };
  };
};

export type TrackingResponseDependencies = {
  navigateTimer: () => void;
  navigateTasks: () => void;
  continueLastTask: () => Promise<boolean>;
  muteToday: () => Promise<void>;
  syncTracking: () => Promise<void>;
};

/** Pure response routing for scheduled nudges and task reminders. */
export async function handleTrackingNotificationResponse(
  response: TrackingNotificationResponse,
  dependencies: TrackingResponseDependencies,
): Promise<void> {
  try {
    const data = response.notification.request.content.data;
    if (!data) return;

    if (data.kind === "task-reminder") {
      dependencies.navigateTasks();
      return;
    }
    if (data.kind !== "tracking") return;

    const nudge = data.nudge;
    const trackable = nudge === "start_day" || nudge === "idle";

    if (trackable && response.actionIdentifier === TRACKING_ACTION_CONTINUE) {
      try {
        await dependencies.continueLastTask();
      } catch {
        // Failed start still opens the Timer tab below.
      }
      dependencies.navigateTimer();
      return;
    }

    if (trackable && response.actionIdentifier === TRACKING_ACTION_NOT_TODAY) {
      await dependencies.muteToday();
      await dependencies.syncTracking();
      return;
    }

    dependencies.navigateTimer();
  } catch {
    // Response handling must never crash the app.
  }
}
