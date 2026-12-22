"use client";

import { useSyncExternalStore } from "react";

/**
 * Shared 30-second clock for tracking reminders and notifications.
 *
 * It intentionally keeps ticking in background tabs so an open workspace can
 * still fire browser notifications; browsers may throttle the interval, which
 * only delays a reminder. Server renders see 0 and show nothing time-based
 * until after hydration.
 */
const TICK_MS = 30_000;

const listeners = new Set<() => void>();
let intervalId: ReturnType<typeof setInterval> | null = null;
let snapshotMs = 0;

function emitTick() {
  snapshotMs = Date.now();
  for (const listener of [...listeners]) {
    listener();
  }
}

function startClock() {
  if (intervalId !== null || typeof window === "undefined") return;
  intervalId = setInterval(emitTick, TICK_MS);
}

function stopClock() {
  if (intervalId === null) return;
  clearInterval(intervalId);
  intervalId = null;
}

function subscribeToClock(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    snapshotMs = Date.now();
    startClock();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopClock();
      snapshotMs = 0;
    }
  };
}

function getSnapshot(): number {
  return snapshotMs;
}

function getServerSnapshot(): number {
  return 0;
}

/** Subscribe to the shared clock; returns 0 during SSR and first hydration. */
export function useTrackingClock(): number {
  return useSyncExternalStore(subscribeToClock, getSnapshot, getServerSnapshot);
}
