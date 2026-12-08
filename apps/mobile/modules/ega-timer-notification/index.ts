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

type TimerNotificationEvent = "onTimerStopPressed" | "onTimerNotificationDismissed";

export type EgaTimerNotificationNativeModule = {
  showTimerNotification(payload: TimerNotificationPayload): void;
  updateTimerNotification(payload: TimerNotificationPayload): void;
  dismissTimerNotification(): void;
  addListener(
    eventName: TimerNotificationEvent,
    listener: (event: { sessionId: string }) => void,
  ): { remove(): void };
};

/**
 * Local Expo module for the timer chronometer notification. Optional on
 * purpose: iOS, web, Expo Go, and unit tests have no Android native module, so
 * every call is a safe no-op there.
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

function addListener(
  eventName: TimerNotificationEvent,
  listener: (sessionId: string) => void,
): () => void {
  if (!EgaTimerNotification) return () => {};
  const subscription = EgaTimerNotification.addListener(eventName, (event) =>
    listener(event.sessionId),
  );
  return () => subscription.remove();
}

/** Subscribe to the notification Stop action; no-op outside Android. */
export function addTimerStopListener(listener: (sessionId: string) => void): () => void {
  return addListener("onTimerStopPressed", listener);
}

/** Subscribe to a swipe-away dismissal; no-op outside Android. */
export function addTimerDismissListener(listener: (sessionId: string) => void): () => void {
  return addListener("onTimerNotificationDismissed", listener);
}

export default EgaTimerNotification;
