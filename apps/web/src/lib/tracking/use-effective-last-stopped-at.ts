"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Prefer the latest server-provided stop time, but remember a stop observed in
 * this tab so the idle bar and notification schedule update immediately even
 * when the layout's server props have not refreshed yet.
 */
export function useEffectiveLastStoppedAt(
  hasActiveTimer: boolean,
  serverLastStoppedAt: string | null,
): string | null {
  const [observedStoppedAt, setObservedStoppedAt] = useState<string | null>(null);
  const wasActiveRef = useRef(hasActiveTimer);

  useEffect(() => {
    if (hasActiveTimer) {
      wasActiveRef.current = true;
      return;
    }
    if (wasActiveRef.current) {
      wasActiveRef.current = false;
      setObservedStoppedAt(new Date().toISOString());
    }
  }, [hasActiveTimer]);

  const serverMs = serverLastStoppedAt ? Date.parse(serverLastStoppedAt) : Number.NaN;
  const observedMs = observedStoppedAt ? Date.parse(observedStoppedAt) : Number.NaN;
  if (
    observedStoppedAt &&
    Number.isFinite(observedMs) &&
    (!Number.isFinite(serverMs) || observedMs > serverMs)
  ) {
    return observedStoppedAt;
  }
  return serverLastStoppedAt;
}
