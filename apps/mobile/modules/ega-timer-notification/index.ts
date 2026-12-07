import { requireNativeModule } from "expo-modules-core";

export type TimerNotificationPayload = {
  timerId: string;
  title: string;
  body: string;
  endsAt: number;
};

export type EgaTimerNotificationNativeModule = {
  showTimerNotification(payload: TimerNotificationPayload): void;
  updateTimerNotification(payload: TimerNotificationPayload): void;
  dismissTimerNotification(): void;
};

/**
 * Local Expo module for the timer foreground/ongoing notification.
 * Phase 3 implements the Android side; the JS surface is fixed now so feature
 * code has one stable contract.
 */
const EgaTimerNotification =
  requireNativeModule<EgaTimerNotificationNativeModule>("EgaTimerNotification");

export function showTimerNotification(payload: TimerNotificationPayload): void {
  EgaTimerNotification.showTimerNotification(payload);
}

export function updateTimerNotification(payload: TimerNotificationPayload): void {
  EgaTimerNotification.updateTimerNotification(payload);
}

export function dismissTimerNotification(): void {
  EgaTimerNotification.dismissTimerNotification();
}

export default EgaTimerNotification;
