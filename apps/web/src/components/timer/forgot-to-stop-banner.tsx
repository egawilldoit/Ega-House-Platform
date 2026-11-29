"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { formatDisplayDuration } from "@/lib/presentation-format";
import {
  getElapsedDurationSeconds,
  isActiveTimerLongRunning,
} from "@/lib/timer-domain";

import { TimerStopForm } from "./timer-stop-form";

type ForgotToStopBannerProps = {
  sessionId: string;
  startedAt: string;
  stopDisabled: boolean;
};

/**
 * Non-blocking forgotten-stop warning for the active session.
 *
 * The clock is measured after mount so server and client markup cannot disagree
 * around the threshold; one 30-second tick is enough for minute precision.
 * Dismissal is local and keyed by session id, so it disappears for this session
 * only and never survives a reload.
 */
export function ForgotToStopBanner({
  sessionId,
  startedAt,
  stopDisabled,
}: ForgotToStopBannerProps) {
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [dismissedSessionId, setDismissedSessionId] = useState<string | null>(null);

  useEffect(() => {
    const updateNow = () => setNowMs(Date.now());
    const timeoutId = window.setTimeout(updateNow, 0);
    const intervalId = window.setInterval(updateNow, 30_000);
    return () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(intervalId);
    };
  }, []);

  if (nowMs === null || dismissedSessionId === sessionId) return null;

  const elapsedSeconds = getElapsedDurationSeconds(startedAt, nowMs);
  if (!isActiveTimerLongRunning(elapsedSeconds)) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="feedback-block feedback-block-warn flex flex-wrap items-center justify-between gap-3"
    >
      <div className="min-w-0">
        <p className="font-medium">
          Running for {formatDisplayDuration(elapsedSeconds, "minute")} — still working?
        </p>
        <p className="mt-0.5 text-[length:var(--text-meta)] text-[color:var(--ega-text-secondary)]">
          Stops now; edit the session in Recent sessions to trim recorded time.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="muted"
          size="sm"
          onClick={() => setDismissedSessionId(sessionId)}
        >
          Keep running
        </Button>
        <TimerStopForm
          sessionId={sessionId}
          returnTo="/timer"
          disabled={stopDisabled}
          size="sm"
        >
          Trim &amp; stop
        </TimerStopForm>
      </div>
    </div>
  );
}
