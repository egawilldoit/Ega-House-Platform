export type HeadlessStopTaskData = {
  sessionId?: unknown;
  pressedAtMs?: unknown;
};

export type HeadlessStopDependencies = {
  stop: (sessionId: string, pressedAtMs: number | undefined) => Promise<unknown>;
  sync: () => Promise<void> | void;
};

export type ParsedHeadlessStop = {
  sessionId: string;
  pressedAtMs: number | undefined;
};

export function parseHeadlessStopData(
  data: HeadlessStopTaskData | null | undefined,
): ParsedHeadlessStop | null {
  if (!data || typeof data.sessionId !== "string") return null;
  const sessionId = data.sessionId.trim();
  if (!sessionId) return null;
  const pressedAtMs =
    typeof data.pressedAtMs === "number" && Number.isFinite(data.pressedAtMs)
      ? data.pressedAtMs
      : undefined;
  return { sessionId, pressedAtMs };
}

/**
 * Builds the Android headless Stop task. Failures are swallowed so the task
 * never rejects: handleNotificationStopAction already persists failed stops and
 * updates the notification, and syncTracking is best-effort reconciliation.
 */
export function createHeadlessStopTask(dependencies: HeadlessStopDependencies) {
  return async (data: HeadlessStopTaskData | null | undefined): Promise<void> => {
    const input = parseHeadlessStopData(data);
    if (!input) return;

    try {
      await dependencies.stop(input.sessionId, input.pressedAtMs);
    } catch {
      // Never throw out of a headless task.
    }

    try {
      await dependencies.sync();
    } catch {
      // Never throw out of a headless task.
    }
  };
}
