"use client";

import { startTransition, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

import { createClient } from "@/lib/supabase/client";
import {
  getRealtimePayloadUpdatedAt,
  subscribeToOwnerScopedRealtimeChanges,
} from "@/lib/supabase/realtime";

type OwnerScopedRealtimeRefreshProps = {
  ownerUserId: string | null;
  channelPrefix: string;
  tables: readonly ("task_sessions" | "tasks" | "week_reviews")[];
  refreshDebounceMs?: number;
  /**
   * Minimum gap between realtime-triggered refreshes. A single write often
   * broadcasts on several tables (and your own Server Action already
   * revalidated the route), so echo payloads inside this window coalesce into
   * at most one delayed refresh instead of an immediate second reload.
   * Defaults to 3000ms.
   */
  refreshCooldownMs?: number;
  /**
   * When false, a payload buffered while the tab was hidden is dropped on
   * visibility instead of triggering a refresh. Use this only when a verified
   * reconcile component (e.g. TimerSyncStatus) owns the visibility refresh, so
   * the two do not refresh the same surface twice. Defaults to true.
   */
  reconcileOnVisibility?: boolean;
  /**
   * Optional table/event filter: only refresh for specific event types
   * or specific tables. If omitted, all matching events trigger refresh.
   */
  eventFilter?: {
    tables?: readonly ("task_sessions" | "tasks" | "week_reviews")[];
    events?: readonly ("INSERT" | "UPDATE" | "DELETE")[];
  };
};

/**
 * Owner-scoped realtime refresh component.
 *
 * Subscribes to Supabase realtime changes for the given owner and tables,
 * then calls router.refresh() after a debounce interval to keep the page
 * up to date.
 *
 * Improvements over the original:
 * - Debounce increased from 250ms to 1000ms to reduce visible page rerenders
 * - Skips router.refresh() when document is hidden (background tab)
 * - Guards against duplicate refresh bursts beyond the first queued one
 * - Optionally filters by table/event type for more targeted refreshes
 * - Cleanup ensures no stale timeouts or subscriptions after unmount
 */
export function OwnerScopedRealtimeRefresh({
  ownerUserId,
  channelPrefix,
  tables,
  refreshDebounceMs = 1000,
  refreshCooldownMs = 3000,
  reconcileOnVisibility = true,
  eventFilter,
}: OwnerScopedRealtimeRefreshProps) {
  const router = useRouter();
  const refreshTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPayloadUpdatedAtRef = useRef<string | null>(null);
  const lastRefreshAtRef = useRef(0);
  const refreshedThroughRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);
  const hasPendingWhileHiddenRef = useRef(false);

  useEffect(() => {
    // Reset mounted state on (re)subscription so a dependency change or remount
    // does not leave isMountedRef stuck at false from the previous cleanup.
    isMountedRef.current = true;
    // The watermark belongs to one owner subscription. After an in-place owner
    // change, keeping the old value would suppress the new owner's earlier
    // updated_at events.
    lastPayloadUpdatedAtRef.current = null;
    lastRefreshAtRef.current = 0;
    refreshedThroughRef.current = null;

    if (!ownerUserId || tables.length === 0) {
      return undefined;
    }

    // A cleaned-up subscription must stay inactive after the next effect starts.
    let isSubscriptionActive = true;
    const supabase = createClient();
    const fireRefresh = () => {
      refreshTimeoutRef.current = null;
      lastRefreshAtRef.current = Date.now();
      // Everything up to the newest payload watermark is about to be
      // reflected by this refresh; later echoes of the same writes are
      // suppressed in onPayload instead of queueing a second reload.
      refreshedThroughRef.current = lastPayloadUpdatedAtRef.current;
      startTransition(() => {
        router.refresh();
      });
    };

    const scheduleRefresh = (options?: { immediate?: boolean }) => {
      if (!isMountedRef.current) {
        return;
      }
      if (typeof document !== "undefined" && document.hidden) {
        hasPendingWhileHiddenRef.current = true;
        return;
      }

      if (refreshTimeoutRef.current) {
        return;
      }

      // Coalescing window: never fire sooner than refreshCooldownMs after the
      // previous realtime refresh. Echoes of your own write (whose Server
      // Action already revalidated this route) land inside the window and
      // collapse into at most one delayed refresh. Visibility catch-up skips
      // the payload debounce (it fires as soon as the cooldown allows).
      const now = Date.now();
      const cooldownRemaining =
        lastRefreshAtRef.current > 0
          ? Math.max(0, lastRefreshAtRef.current + refreshCooldownMs - now)
          : 0;
      const delay = options?.immediate
        ? cooldownRemaining
        : Math.max(refreshDebounceMs, cooldownRemaining);

      refreshTimeoutRef.current = setTimeout(() => {
        if (!isMountedRef.current) {
          refreshTimeoutRef.current = null;
          return;
        }
        if (typeof document !== "undefined" && document.hidden) {
          refreshTimeoutRef.current = null;
          hasPendingWhileHiddenRef.current = true;
          return;
        }
        fireRefresh();
      }, delay);
    };

    const handleVisibilityChange = () => {
      if (!isMountedRef.current) {
        return;
      }
      if (typeof document === "undefined") {
        return;
      }
      if (!document.hidden && hasPendingWhileHiddenRef.current) {
        hasPendingWhileHiddenRef.current = false;
        // A verified reconcile component handles this transition; refreshing
        // here too would duplicate the same server work.
        if (!reconcileOnVisibility) {
          return;
        }
        scheduleRefresh({ immediate: true });
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    const unsubscribe = subscribeToOwnerScopedRealtimeChanges(supabase, {
      ownerUserId,
      tables,
      channelPrefix,
      onPayload: (payload) => {
        // Ignore callbacks from an unmounted component or retired subscription.
        if (!isSubscriptionActive || !isMountedRef.current) {
          return;
        }

        // Table/event filtering if configured
        if (eventFilter) {
          if (
            eventFilter.tables &&
            eventFilter.tables.length > 0 &&
            !eventFilter.tables.includes(payload.table as "task_sessions" | "tasks" | "week_reviews")
          ) {
            return;
          }
          if (
            eventFilter.events &&
            eventFilter.events.length > 0 &&
            !eventFilter.events.includes(payload.eventType)
          ) {
            return;
          }
        }

        const payloadUpdatedAt = getRealtimePayloadUpdatedAt(payload);
        if (
          payloadUpdatedAt &&
          lastPayloadUpdatedAtRef.current &&
          payloadUpdatedAt < lastPayloadUpdatedAtRef.current
        ) {
          return;
        }

        if (payloadUpdatedAt) {
          lastPayloadUpdatedAtRef.current = payloadUpdatedAt;
        }

        // Self-echo suppression: this payload is already reflected by the
        // last refresh we fired (same write broadcast on another table, or
        // the echo of a write this tab's Server Action already revalidated).
        if (
          payloadUpdatedAt &&
          refreshedThroughRef.current &&
          payloadUpdatedAt <= refreshedThroughRef.current
        ) {
          return;
        }

        if (typeof document !== "undefined" && document.hidden) {
          hasPendingWhileHiddenRef.current = true;
          return;
        }

        scheduleRefresh();
      },
    });

    return () => {
      isSubscriptionActive = false;
      isMountedRef.current = false;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      if (refreshTimeoutRef.current) {
        clearTimeout(refreshTimeoutRef.current);
        refreshTimeoutRef.current = null;
      }
      hasPendingWhileHiddenRef.current = false;
      unsubscribe();
    };
  }, [channelPrefix, ownerUserId, reconcileOnVisibility, refreshCooldownMs, refreshDebounceMs, router, tables, eventFilter]);

  return null;
}
