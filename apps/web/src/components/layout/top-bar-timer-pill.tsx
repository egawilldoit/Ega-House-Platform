"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Square } from "lucide-react";

import { useOptionalActiveTimer } from "@/components/timer/floating-timer/active-timer-provider";
import {
  formatDurationClock,
  formatDurationHourMinute,
  getElapsedDurationSeconds,
} from "@/lib/timer-domain";
import { useCanonicalUrl } from "@/lib/use-canonical-url";

const TIMER_DOCUMENT_TITLE_PATTERN = /^\d{2,}:\d{2} · EGA House$/;
const DEFAULT_DOCUMENT_TITLE = "EGA House";

/**
 * The elapsed clock the pill renders. Server renders and client ticks can land
 * on different seconds, so the visible value is hydration-suppressed; the title
 * keeps second precision locally without a per-second server read.
 */
function useElapsedSeconds(startedAt: string | null) {
  const [elapsedSeconds, setElapsedSeconds] = useState(() =>
    startedAt ? getElapsedDurationSeconds(startedAt) : 0,
  );
  const [renderedStartedAt, setRenderedStartedAt] = useState(startedAt);

  if (renderedStartedAt !== startedAt) {
    // A switch replaces the start instant; reset before paint instead of
    // showing the previous session's elapsed time for one frame.
    setRenderedStartedAt(startedAt);
    setElapsedSeconds(startedAt ? getElapsedDurationSeconds(startedAt) : 0);
  }

  useEffect(() => {
    if (!startedAt) {
      return;
    }

    let hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    const update = () => setElapsedSeconds(getElapsedDurationSeconds(startedAt));

    update();
    const intervalId = window.setInterval(() => {
      if (!hidden) {
        update();
      }
    }, 1000);

    const handleVisibility = () => {
      const nextHidden = document.visibilityState === "hidden";
      if (hidden && !nextHidden) {
        update();
      }
      hidden = nextHidden;
    };

    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [startedAt]);

  return elapsedSeconds;
}

/**
 * Mirror elapsed time into the browser tab while a session runs.
 *
 * The last non-timer title is remembered and restored on stop or unmount. A
 * route change updates `document.title` from metadata; the next tick captures
 * that page title before writing the timer title, so stopping later restores the
 * page the owner is actually on rather than a stale entry title.
 */
function useTimerDocumentTitle(startedAt: string | null) {
  useEffect(() => {
    if (!startedAt || typeof document === "undefined") {
      return;
    }

    let baseTitle: string | null = null;
    const apply = () => {
      const currentTitle = document.title;
      if (!TIMER_DOCUMENT_TITLE_PATTERN.test(currentTitle)) {
        baseTitle = currentTitle;
      }

      const nextTitle = `${formatDurationHourMinute(
        getElapsedDurationSeconds(startedAt),
      )} · EGA House`;
      if (currentTitle !== nextTitle) {
        document.title = nextTitle;
      }
    };

    apply();
    const intervalId = window.setInterval(apply, 1000);

    return () => {
      window.clearInterval(intervalId);
      if (TIMER_DOCUMENT_TITLE_PATTERN.test(document.title)) {
        document.title = baseTitle ?? DEFAULT_DOCUMENT_TITLE;
      }
    };
  }, [startedAt]);
}

/**
 * Compact global timer: task context, live elapsed time and a stop control.
 *
 * It reads the one canonical active-session provider so every workspace route
 * shows the same server-derived session; the island only ticks the display
 * locally between renders and never polls the server.
 */
export function TopBarTimerPill() {
  const canonicalUrl = useCanonicalUrl();
  const activeTimer = useOptionalActiveTimer();
  const session = activeTimer?.session ?? null;
  const elapsedSeconds = useElapsedSeconds(session?.startedAt ?? null);

  useTimerDocumentTitle(session?.startedAt ?? null);

  if (!activeTimer || !session) {
    return null;
  }

  const stopPending = activeTimer.stopPending;

  return (
    <div className="topbar-timer-pill" data-testid="topbar-timer-pill">
      <Link
        href={canonicalUrl.resolve("/timer")}
        className="topbar-timer-pill__title"
        title={session.taskTitle}
        aria-label={`Focus timer running: ${session.taskTitle}. Open timer.`}
      >
        <span className="topbar-timer-pill__dot" aria-hidden="true" />
        <span className="topbar-timer-pill__label">{session.taskTitle}</span>
      </Link>
      <span
        className="topbar-timer-pill__clock"
        aria-hidden="true"
        suppressHydrationWarning
      >
        {formatDurationClock(elapsedSeconds)}
      </span>
      <button
        type="button"
        className="topbar-timer-pill__stop"
        onClick={() => activeTimer.stopSession(session.sessionId)}
        disabled={stopPending}
        aria-label={`Stop timer for ${session.taskTitle}`}
        title="Stop timer"
      >
        <Square aria-hidden="true" />
      </button>
    </div>
  );
}
