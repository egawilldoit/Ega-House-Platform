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
  timerId: string;
  title: string;
  endsAt: number;
};

function toPayload(state: TimerNotificationState): TimerNotificationPayload {
  return {
    timerId: state.timerId,
    title: state.title,
    body: `${state.title} is running`,
    endsAt: state.endsAt,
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
