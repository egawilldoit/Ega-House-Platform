"use client";

import { startTransition, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

type RefreshOnFocusProps = {
  /** Debounce coalesces focus + visibilitychange into one refresh. */
  debounceMs?: number;
  /**
   * Minimum time between automatic refreshes. The page was just server-
   * rendered, so focus/visibility events inside this window (quick alt-tabs,
   * window clicks) never reload the surface.
   */
  minIntervalMs?: number;
};

/**
 * Refresh a server-rendered surface when the tab becomes visible or focused —
 * at most once per `minIntervalMs` cooldown.
 *
 * MONEY-02 needs externally written rows (for example an MCP edit) to appear
 * after a reload/focus without adding a realtime subscription for the expense
 * ledger. Server components stay dynamic, so one router.refresh() re-reads the
 * canonical repository; this component only decides when to ask. The cooldown
 * (`lastRefreshAt`, with `hiddenAt` tracking how long the tab was away) keeps
 * quick alt-tabs from spamming refreshes while still picking up external
 * writes after the window has elapsed.
 */
export function RefreshOnFocus({ debounceMs = 250, minIntervalMs = 60_000 }: RefreshOnFocusProps) {
  const router = useRouter();
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  // The initial server render is fresh as of mount, so it counts as the last
  // refresh for cooldown purposes.
  const lastRefreshAtRef = useRef(Date.now());
  const hiddenAtRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;

    const cooldownElapsed = () => Date.now() - lastRefreshAtRef.current >= minIntervalMs;

    const schedule = () => {
      if (!mountedRef.current) return;
      if (typeof document !== "undefined" && document.hidden) {
        hiddenAtRef.current ??= Date.now();
        return;
      }
      if (timeoutRef.current) return;
      if (!cooldownElapsed()) return;
      timeoutRef.current = setTimeout(() => {
        timeoutRef.current = null;
        if (!mountedRef.current) return;
        if (typeof document !== "undefined" && document.hidden) return;
        // Recheck at fire time: another path may have refreshed meanwhile.
        if (!cooldownElapsed()) return;
        lastRefreshAtRef.current = Date.now();
        hiddenAtRef.current = null;
        startTransition(() => {
          router.refresh();
        });
      }, debounceMs);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenAtRef.current ??= Date.now();
        return;
      }
      // Back visible: the away duration is tracked for the cooldown decision
      // above; schedule() enforces the minimum interval either way.
      schedule();
    };

    window.addEventListener("focus", schedule);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      mountedRef.current = false;
      window.removeEventListener("focus", schedule);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [debounceMs, minIntervalMs, router]);

  return null;
}
