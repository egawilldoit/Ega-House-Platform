import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

/** Count-up payload for the ongoing focus-timer notification. */
export type TimerNotificationPayload = {
  sessionId: string;
  title: string;
  body: string;
  /** Epoch milliseconds when the focus session started. */
  startedAtMs: number;
};

export type EgaTimerNotificationNativeModule = {
  showTimerNotification(payload: TimerNotificationPayload): void;
  updateTimerNotification(payload: TimerNotificationPayload): void;
  dismissTimerNotification(): void;
  addListener(
    eventName: "onTimerStopPressed",
    listener: (event: { sessionId: string }) => void,
  ): { remove(): void };
};

/**
 * Local Expo module for the timer chronometer notification. Optional on
 * purpose: iOS, web, Expo Go, and unit tests have no Android native module, so
 * every call is a safe no-op there. Phase 3 implements the Android side.
 */
const EgaTimerNotification =
  Platform.OS === "android"
    ? requireOptionalNativeModule<EgaTimerNotificationNativeModule>("EgaTimerNotification")
    : null;

export function showTimerNotification(payload: TimerNotificationPayload): void {
  EgaTimerNotification?.showTimerNotification(payload);
}

export function updateTimerNotification(payload: TimerNotificationPayload): void {
  EgaTimerNotification?.updateTimerNotification(payload);
}

export function dismissTimerNotification(): void {
  EgaTimerNotification?.dismissTimerNotification();
}

/** Subscribe to the notification Stop action; no-op outside Android. */
export function addTimerStopListener(listener: (sessionId: string) => void): () => void {
  if (!EgaTimerNotification) return () => {};
  const subscription = EgaTimerNotification.addListener("onTimerStopPressed", (event) =>
    listener(event.sessionId),
  );
  return () => subscription.remove();
}

export default EgaTimerNotification;
