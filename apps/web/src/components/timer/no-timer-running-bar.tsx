"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Play } from "lucide-react";

import { startTimerAction } from "@/app/(workspace)/timer/actions";
import { useOptionalActiveTimer } from "@/components/timer/floating-timer/active-timer-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { cn } from "@/lib/utils";
import { formatSinceLastStop, getNoTimerBarVisibility } from "@/lib/tracking/bar";
import { useEffectiveLastStoppedAt } from "@/lib/tracking/use-effective-last-stopped-at";
import { useTrackingClock } from "@/lib/tracking/use-tracking-clock";
import {
  updateWebTrackingSettings,
  useWebTrackingSettings,
} from "@/lib/tracking/use-web-tracking-settings";

export type NoTimerContinueCandidate = {
  taskId: string;
  taskTitle: string;
};

type NoTimerRunningBarProps = {
  timezone: string | null;
  lastStoppedAt: string | null;
  continueCandidate: NoTimerContinueCandidate | null;
};

/**
 * Compact global reminder that the owner is inside work hours with no timer.
 * Visibility derives from the shared active-timer client state so starting or
 * stopping a timer reflects immediately without a server round trip.
 */
export function NoTimerRunningBar({
  timezone,
  lastStoppedAt,
  continueCandidate,
}: NoTimerRunningBarProps) {
  const pathname = usePathname();
  const settings = useWebTrackingSettings();
  const activeTimer = useOptionalActiveTimer();
  const session = activeTimer?.session ?? null;
  const nowMs = useTrackingClock();
  const effectiveLastStoppedAt = useEffectiveLastStoppedAt(
    Boolean(session),
    lastStoppedAt,
  );
  const [returnTo, setReturnTo] = useState(pathname || "/");

  useEffect(() => {
    const location = window.location;
    const currentPath =
      !pathname || location.pathname === pathname
        ? location.pathname
        : pathname;
    setReturnTo(`${currentPath}${location.search}${location.hash}`);
  }, [pathname]);

  if (nowMs <= 0) return null;
  const now = new Date(nowMs);
  const visibility = getNoTimerBarVisibility({
    settings,
    now,
    timezone,
    pathname,
    hasActiveTimer: Boolean(session),
  });
  if (!visibility.show) return null;

  const sinceLastStop = formatSinceLastStop(effectiveLastStoppedAt, now);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="no-timer-running-bar"
      className="border-b border-[var(--ega-border)] bg-[var(--ega-surface-subtle)]"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 sm:px-6">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <p className="text-[length:var(--text-meta-lg)] font-semibold text-[color:var(--ega-text)]">
            No timer running
          </p>
          {sinceLastStop ? (
            <p className="text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
              Last stopped {sinceLastStop}
            </p>
          ) : null}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {continueCandidate ? (
            <form action={startTimerAction} className="min-w-0">
              <input
                type="hidden"
                name="taskId"
                value={continueCandidate.taskId}
              />
              <input type="hidden" name="returnTo" value={returnTo} />
              <PendingSubmitButton
                type="submit"
                variant="secondary"
                size="sm"
                pendingLabel="Starting…"
                aria-label={`Continue ${continueCandidate.taskTitle}`}
                title={`Continue ${continueCandidate.taskTitle}`}
                className="inline-flex max-w-[min(18rem,75vw)] items-center gap-1.5 truncate px-3"
              >
                <Play className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  Continue {continueCandidate.taskTitle}
                </span>
              </PendingSubmitButton>
            </form>
          ) : null}

          <Link
            href="/timer"
            className={cn(
              buttonVariants({ variant: "ghost", size: "sm" }),
              "inline-flex items-center justify-center rounded-full font-medium",
            )}
          >
            Choose task
          </Link>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              updateWebTrackingSettings({ mutedDate: visibility.todayDate })
            }
          >
            Not today
          </Button>
        </div>
      </div>
    </div>
  );
}
