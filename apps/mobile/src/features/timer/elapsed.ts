function pad(value: number): string {
  return value.toString().padStart(2, "0");
}

/** Elapsed time from an ISO timestamp or epoch ms, clamped for clock skew. */
export function computeElapsedMs(startedAt: string | number, nowMs = Date.now()): number {
  const startedAtMs = typeof startedAt === "number" ? startedAt : Date.parse(startedAt);
  if (!Number.isFinite(startedAtMs)) return 0;
  return Math.max(0, nowMs - startedAtMs);
}

/** `HH:MM:SS` once an hour has elapsed, otherwise `MM:SS`. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}
