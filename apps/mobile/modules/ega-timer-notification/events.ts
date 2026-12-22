/** Payload emitted by the native timer notification module. */
export type TimerNotificationEventPayload = {
  sessionId: string;
  /** Epoch milliseconds when the owner pressed Stop, when the native side provides it. */
  pressedAtMs?: number;
};

type TimerStopListener = (sessionId: string, pressedAtMs: number | undefined) => void;

/**
 * Adapts the native stop event to the two-argument listener contract while
 * keeping one-argument listeners source-compatible.
 */
export function toTimerStopEventHandler(
  listener: TimerStopListener,
): (event: TimerNotificationEventPayload) => void {
  return (event) => {
    listener(event.sessionId, event.pressedAtMs);
  };
}
