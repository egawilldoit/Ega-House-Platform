export type TimerTaskAction =
  | { kind: "start"; taskId: string }
  | { kind: "switch"; input: { taskId: string; sessionId: string } };

/**
 * One active session per owner: starting another task while a timer runs must
 * switch, not call start again (the server answers 409).
 */
export function resolveTimerTaskAction(
  taskId: string,
  activeSessionId?: string | null,
): TimerTaskAction {
  return activeSessionId
    ? { kind: "switch", input: { taskId, sessionId: activeSessionId } }
    : { kind: "start", taskId };
}
