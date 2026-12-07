/**
 * Pure state transitions for the active-timer provider.
 *
 * Extracted from `active-timer-provider.tsx` verbatim: initial-state
 * derivation, read-result signatures, and server-snapshot reconciliation
 * (which must never resurrect a session a confirmed stop already ended, nor
 * discard in-flight local operation state). Keeping these pure functions out
 * of the React component makes the provider itself a thin subscription +
 * rendering shell and lets the transitions be read/tested in isolation.
 */
import type {
  ActiveTimerReadResult,
  ActiveTimerSessionSnapshot,
  ActiveTimerSyncPhase,
} from "@/lib/timer/active-timer-contract";

/** Minimum gap between automatic canonical refreshes. */
export const MIN_AUTOMATIC_REFRESH_INTERVAL_MS = 1500;
export const FOCUS_REFRESH_COOLDOWN_MS = 30_000;
export const REALTIME_DEBOUNCE_MS = 750;
export const REFRESH_TIMEOUT_MS = 10_000;
export const TIMEOUT_MESSAGE = "Timer sync timed out. Showing the last known state.";

export type ProviderState = {
  session: ActiveTimerSessionSnapshot | null;
  phase: ActiveTimerSyncPhase;
  message: string | null;
  syncedAt: string | null;
  stopPendingSessionId: string | null;
  stopError: string | null;
  popoutError: string | null;
};


export function toInitialState(result: ActiveTimerReadResult): ProviderState {
  if (result.ok) {
    return {
      session: result.session,
      phase: "synced",
      message: null,
      syncedAt: result.syncedAt,
      stopPendingSessionId: null,
      stopError: null,
      popoutError: null,
    };
  }

  return {
    session: null,
    phase: result.reason === "unauthenticated" ? "unauthenticated" : "stale",
    message: result.message,
    syncedAt: null,
    stopPendingSessionId: null,
    stopError: null,
    popoutError: null,
  };
}

export function resultSignature(result: ActiveTimerReadResult) {
  return result.ok
    ? `ok:${result.session?.sessionId ?? "none"}:${result.session?.startedAt ?? ""}:${result.syncedAt}`
    : `error:${result.reason}:${result.message}`;
}

/**
 * Apply a newer server-rendered snapshot without discarding local operation
 * state (an in-flight stop, popout ownership or a popout error).
 */
export function applyServerSnapshot(
  previous: ProviderState,
  result: ActiveTimerReadResult,
): ProviderState {
  if (result.ok) {
    const incomingSyncedAt = Date.parse(result.syncedAt);
    const currentSyncedAt = previous.syncedAt
      ? Date.parse(previous.syncedAt)
      : Number.NaN;
    if (
      Number.isFinite(incomingSyncedAt) &&
      Number.isFinite(currentSyncedAt) &&
      incomingSyncedAt < currentSyncedAt
    ) {
      // A router.refresh started before a stop can commit after it. Never let
      // an older server snapshot resurrect a session already confirmed stopped.
      return previous;
    }

    return {
      ...previous,
      session: result.session,
      phase: "synced",
      message: null,
      syncedAt: result.syncedAt,
      stopError:
        previous.session?.sessionId === result.session?.sessionId
          ? previous.stopError
          : null,
    };
  }

  if (result.reason === "unauthenticated") {
    return {
      ...previous,
      session: null,
      phase: "unauthenticated",
      message: result.message,
      stopPendingSessionId: null,
    };
  }

  return {
    ...previous,
    phase: previous.phase === "unauthenticated" ? previous.phase : "stale",
    message: result.message,
  };
}
