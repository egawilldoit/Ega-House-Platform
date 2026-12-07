import {
  dismissTimerNotification,
  showTimerNotification,
  updateTimerNotification,
  type TimerNotificationPayload,
} from "../../../modules/ega-timer-notification";

/**
 * The single notification engine for timer alerts. Feature code calls this
 * facade; it never imports the native module or expo-notifications directly.
 */
export type TimerNotificationState = {
  sessionId: string;
  title: string;
  startedAtMs: number;
};

function toPayload(state: TimerNotificationState): TimerNotificationPayload {
  return {
    sessionId: state.sessionId,
    title: state.title,
    body: `${state.title} is running`,
    startedAtMs: state.startedAtMs,
  };
}

export const timerNotificationService = {
  show(state: TimerNotificationState): void {
    showTimerNotification(toPayload(state));
  },
  update(state: TimerNotificationState): void {
    updateTimerNotification(toPayload(state));
  },
  dismiss(): void {
    dismissTimerNotification();
  },
};
