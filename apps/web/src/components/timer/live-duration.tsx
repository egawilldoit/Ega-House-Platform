"use client";

import { memo } from "react";

import { useSecondTick } from "@/lib/hooks/use-second-tick";
import {
  formatDurationClock,
  getElapsedDurationSeconds,
} from "@/lib/timer-domain";

type LiveDurationProps = {
  startedAt: string;
  /** Visual size of the elapsed clock. */
  size?: "md" | "lg";
  label?: string;
  className?: string;
};

/**
 * Isolated 1-second tick.
 *
 * The ticking subscription deliberately lives in this leaf component so parent
 * trees never re-render once per second. It rides the shared clock store
 * (`useSecondTick`) instead of owning a private interval + visibility
 * handling, and derives elapsed seconds from the start instant on every tick.
 */
function LiveDurationComponent({
  startedAt,
  size = "lg",
  label = "Elapsed",
  className,
}: LiveDurationProps) {
  useSecondTick(true);
  const elapsedSeconds = getElapsedDurationSeconds(startedAt);

  return (
    <div className={className}>
      <p className="glass-label">{label}</p>
      <p
        className={
          size === "lg"
            ? "mt-1 font-mono text-3xl font-semibold tabular-nums tracking-[0.06em] text-[color:var(--ega-text)] sm:text-4xl"
            : "mt-0.5 font-mono text-xl font-semibold tabular-nums tracking-[0.04em] text-[color:var(--ega-text)]"
        }
        suppressHydrationWarning
      >
        {formatDurationClock(elapsedSeconds)}
      </p>
    </div>
  );
}

export const LiveDuration = memo(LiveDurationComponent);
