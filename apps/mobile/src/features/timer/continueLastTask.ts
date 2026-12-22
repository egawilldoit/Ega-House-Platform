import type {
  TimerSessionItem,
  TimerSessionListResponse,
  TimerWorkspaceState,
} from "@ega/contracts/mobile";

export const CONTINUE_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

export type ContinueLastTaskDependencies = {
  now: () => number;
  loadWorkspace: () => Promise<TimerWorkspaceState>;
  loadSessions: (fromIso: string, toIso: string) => Promise<TimerSessionListResponse>;
  startTask: (taskId: string) => Promise<void>;
};

function sessionRecencyMs(session: TimerSessionItem): number {
  const ended = session.endedAt === null ? Number.NaN : Date.parse(session.endedAt);
  if (Number.isFinite(ended)) return ended;
  return Date.parse(session.startedAt);
}

export function pickMostRecentSession(
  sessions: readonly TimerSessionItem[],
): TimerSessionItem | null {
  let best: TimerSessionItem | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const session of sessions) {
    const ms = sessionRecencyMs(session);
    if (!Number.isFinite(ms) || ms < bestMs) continue;
    best = session;
    bestMs = ms;
  }
  return best;
}

/**
 * Continue the last task worked in the last 7 days. If the server already
 * reports a running timer, no second timer is started. Never throws.
 *
 * Single-flight: overlapping taps share one attempt, so a deep link or button
 * tap starts at most one timer.
 */
export function createContinueLastTask(dependencies: ContinueLastTaskDependencies) {
  let inFlight: Promise<boolean> | null = null;

  const run = async (): Promise<boolean> => {
    try {
      const workspace = await dependencies.loadWorkspace();
      if (workspace.activeSession) return true;

      const nowMs = dependencies.now();
      const fromIso = new Date(nowMs - CONTINUE_LOOKBACK_MS).toISOString();
      const toIso = new Date(nowMs).toISOString();
      const sessions = await dependencies.loadSessions(fromIso, toIso);
      const recent = pickMostRecentSession(sessions.sessions);
      if (!recent) return false;

      await dependencies.startTask(recent.taskId);
      return true;
    } catch {
      return false;
    }
  };

  return (): Promise<boolean> => {
    if (inFlight) return inFlight;
    const attempt = run().finally(() => {
      inFlight = null;
    });
    inFlight = attempt;
    return attempt;
  };
}

async function loadApi() {
  const { getApiClient, unwrapApiResult } = await import("../../lib/api");
  return { client: getApiClient(), unwrapApiResult };
}

const defaultContinueLastTask = createContinueLastTask({
  now: () => Date.now(),
  async loadWorkspace() {
    const { client, unwrapApiResult } = await loadApi();
    return unwrapApiResult(await client.timer.workspace());
  },
  async loadSessions(fromIso, toIso) {
    const { client, unwrapApiResult } = await loadApi();
    return unwrapApiResult(await client.timer.sessions(fromIso, toIso));
  },
  async startTask(taskId) {
    const { client, unwrapApiResult } = await loadApi();
    unwrapApiResult(await client.timer.start(taskId));
    // The timer already started on the server: local refresh and replanning
    // are best effort and must not turn a successful start into failure.
    try {
      const [{ queryClient }, { syncTracking }] = await Promise.all([
        import("../../lib/query-client"),
        import("../../background/trackingSync"),
      ]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["timer"] }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      ]);
      void syncTracking();
    } catch {
      // A later foreground sync will catch up.
    }
  },
});

export function continueLastTask(): Promise<boolean> {
  return defaultContinueLastTask();
}
