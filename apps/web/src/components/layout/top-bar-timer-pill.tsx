"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Square } from "lucide-react";

import { useOptionalActiveTimer } from "@/components/timer/floating-timer/active-timer-provider";
import { useSecondTick } from "@/lib/hooks/use-second-tick";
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
  // Shared 1s store: re-renders derive elapsed from the current start instant,
  // so a session switch never shows the previous session's time for a frame.
  useSecondTick(startedAt !== null);
  return startedAt ? getElapsedDurationSeconds(startedAt) : 0;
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
  const baseTitleRef = useRef<string | null>(null);
  const tickMs = useSecondTick(startedAt !== null);

  useEffect(() => {
    if (!startedAt || typeof document === "undefined") {
      return;
    }

    const currentTitle = document.title;
    if (!TIMER_DOCUMENT_TITLE_PATTERN.test(currentTitle)) {
      baseTitleRef.current = currentTitle;
    }

    const nextTitle = `${formatDurationHourMinute(
      getElapsedDurationSeconds(startedAt),
    )} · EGA House`;
    if (currentTitle !== nextTitle) {
      document.title = nextTitle;
    }
  }, [startedAt, tickMs]);

  useEffect(() => {
    if (!startedAt || typeof document === "undefined") {
      return;
    }

    return () => {
      if (TIMER_DOCUMENT_TITLE_PATTERN.test(document.title)) {
        document.title = baseTitleRef.current ?? DEFAULT_DOCUMENT_TITLE;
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
