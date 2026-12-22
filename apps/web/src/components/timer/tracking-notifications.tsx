"use client";

import { useEffect } from "react";

import { useOptionalActiveTimer } from "@/components/timer/floating-timer/active-timer-provider";
import {
  claimTrackingNotificationSlot,
  getDueTrackingNotification,
  readLastTrackingNotificationMs,
  TRACKING_NOTIFICATION_PATH,
} from "@/lib/tracking/notifications";
import { useEffectiveLastStoppedAt } from "@/lib/tracking/use-effective-last-stopped-at";
import { useTrackingClock } from "@/lib/tracking/use-tracking-clock";
import { useWebTrackingSettings } from "@/lib/tracking/use-web-tracking-settings";

type TrackingNotificationsProps = {
  timezone: string | null;
  lastStoppedAt: string | null;
};

/**
 * Opt-in browser notifications while any workspace tab is open. A fixed tag and
 * a shared localStorage timestamp keep multiple tabs from duplicating a nudge.
 */
export function TrackingNotifications({
  timezone,
  lastStoppedAt,
}: TrackingNotificationsProps) {
  const settings = useWebTrackingSettings();
  const activeTimer = useOptionalActiveTimer();
  const session = activeTimer?.session ?? null;
  const nowMs = useTrackingClock();
  const effectiveLastStoppedAt = useEffectiveLastStoppedAt(
    Boolean(session),
    lastStoppedAt,
  );

  useEffect(() => {
    if (nowMs <= 0) return;
    if (typeof window === "undefined" || typeof Notification === "undefined") {
      return;
    }
    if (Notification.permission !== "granted") return;

    const due = getDueTrackingNotification({
      now: new Date(nowMs),
      settings,
      timezone,
      activeStartedAt: session?.startedAt ?? null,
      activeTaskTitle: session?.taskTitle ?? null,
      lastStoppedAt: effectiveLastStoppedAt,
      lastNotifiedMs: readLastTrackingNotificationMs(),
    });
    if (!due) return;
    if (!claimTrackingNotificationSlot(due.slotMs)) return;

    try {
      const notification = new Notification(due.title, {
        tag: due.tag,
        body: due.body,
      });
      notification.onclick = (event) => {
        event.preventDefault();
        window.focus();
        notification.close();
        window.location.assign(TRACKING_NOTIFICATION_PATH);
      };
    } catch {
      // Some browsers expose Notification but refuse construction (for example
      // without a service worker); reminders in the UI still work.
    }
  }, [effectiveLastStoppedAt, nowMs, session, settings, timezone]);

  return null;
}
