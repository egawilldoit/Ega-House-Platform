import type { PendingStop } from "./pendingStop";

type ErrorLike = { readonly code?: unknown; readonly status?: unknown };

function isErrorLike(value: unknown): value is ErrorLike {
  return typeof value === "object" && value !== null;
}

/** The server says this session is not open any more (already stopped or gone). */
export function isSessionGoneError(error: unknown): boolean {
  if (!isErrorLike(error)) return false;
  return error.code === "NOT_FOUND" || error.status === 404;
}

/** A 400 validation response; only used to fall back when endedAt was rejected. */
export function isValidationError(error: unknown): boolean {
  if (!isErrorLike(error)) return false;
  return error.code === "VALIDATION" || error.status === 400;
}

/**
 * ISO endedAt for a Stop press, omitting it when the press time is not after
 * the session start (device clock skew) so the server can use its own clock.
 */
export function resolveStopEndedAt(
  stoppedAtMs: number | undefined,
  startedAtMs: number | undefined,
): string | undefined {
  if (typeof stoppedAtMs !== "number" || !Number.isFinite(stoppedAtMs)) return undefined;
  if (
    typeof startedAtMs === "number" &&
    Number.isFinite(startedAtMs) &&
    stoppedAtMs <= startedAtMs
  ) {
    return undefined;
  }
  return new Date(stoppedAtMs).toISOString();
}

/**
 * Send a stop with the original press time. A 404 means the session is no
 * longer open (success), and a 400 validation on endedAt retries without it.
 */
export async function stopSessionWithEndedAt(
  sessionId: string,
  endedAt: string | undefined,
  stop: (sessionId: string, endedAt?: string) => Promise<void>,
): Promise<"stopped" | "gone"> {
  try {
    await stop(sessionId, endedAt);
    return "stopped";
  } catch (error) {
    if (isSessionGoneError(error)) return "gone";
    if (endedAt !== undefined && isValidationError(error)) {
      try {
        await stop(sessionId);
        return "stopped";
      } catch (fallbackError) {
        if (isSessionGoneError(fallbackError)) return "gone";
        throw fallbackError;
      }
    }
    throw error;
  }
}

/** Keep the earliest press time when a retry for the same session fails again. */
export function preserveEarlierPendingStop(
  existing: PendingStop | null,
  sessionId: string,
  stoppedAtMs: number,
): PendingStop {
  if (existing && existing.sessionId === sessionId) {
    return {
      sessionId,
      stoppedAtMs: Math.min(existing.stoppedAtMs, stoppedAtMs),
    };
  }
  return { sessionId, stoppedAtMs };
}
