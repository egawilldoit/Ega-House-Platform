"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * One shared 1-second clock for every ticking timer surface.
 *
 * Previously each surface (`LiveDuration`, floating chip, popout elapsed,
 * top-bar pill + document title, today block budget) owned a private
 * `setInterval(1000)` plus its own visibility handling, so a running focus
 * timer kept up to six competing intervals firing on slightly different
 * phases. They now all subscribe to this single module-level store:
 *
 * - Exactly one interval exists while anyone is subscribed; it starts on the
 *   first subscriber and stops when the last one unsubscribes.
 * - The interval pauses while the document is hidden and fires one immediate
 *   sync tick when the document becomes visible again, so returning to the
 *   tab never shows a stale-yet-ticking clock.
 * - The snapshot is the epoch-ms of the last tick (0 before the first tick
 *   and during SSR). Callers may use it directly as "now" or simply re-render
 *   on it and recompute from their own start instant.
 */

const TICK_MS = 1000;

const listeners = new Set<() => void>();
let intervalId: ReturnType<typeof setInterval> | null = null;
let snapshotMs = 0;

function emitTick() {
  snapshotMs = Date.now();
  for (const listener of [...listeners]) {
    listener();
  }
}

function clearTimer() {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

function startTimer() {
  if (intervalId !== null || typeof window === "undefined") {
    return;
  }
  intervalId = setInterval(() => {
    if (typeof document === "undefined" || document.visibilityState !== "hidden") {
      emitTick();
    }
  }, TICK_MS);
}

function handleVisibilityChange() {
  if (typeof document === "undefined") {
    return;
  }
  if (document.visibilityState === "hidden") {
    clearTimer();
    return;
  }
  // Visible again: restart the cadence and sync once immediately rather than
  // waiting up to a second while showing the pre-hide value.
  startTimer();
  emitTick();
}

function subscribeToSecondTick(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);

  if (listeners.size === 1) {
    snapshotMs = Date.now();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    startTimer();
  }

  return () => {
    listeners.delete(onStoreChange);
    if (listeners.size === 0) {
      clearTimer();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    }
  };
}

function getSnapshot(): number {
  return snapshotMs;
}

function getServerSnapshot(): number {
  return 0;
}

function getZeroSnapshot(): number {
  return 0;
}

/**
 * Subscribe to the shared 1s tick. Returns the epoch-ms of the most recent
 * tick, or 0 while `active` is false / during SSR. Pass `active={false}` for
 * surfaces that only need the clock while a session is running.
 */
export function useSecondTick(active = true): number {
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      active ? subscribeToSecondTick(onStoreChange) : () => {},
    [active],
  );

  // Inactive surfaces read a stable 0 rather than the store's last tick.
  return useSyncExternalStore(
    subscribe,
    active ? getSnapshot : getZeroSnapshot,
    getServerSnapshot,
  );
}
