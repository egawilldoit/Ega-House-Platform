import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/services/auth-service";
import { getWeekBounds } from "@/lib/review-week";
import { getLocalDateInTimezone } from "@ega/domain";
import { getRequestTimeContextRepository } from "@/lib/request-time-context";
import { createAuthenticatedActor } from "@ega/application/auth/actor";

export type WorkspaceShellPrioritySignal =
  | "active_timer"
  | "overdue"
  | "due_today"
  | "blocked"
  | "review_missing"
  | "clear";

export type WorkspaceShellMetricsSnapshot = {
  hasActiveTimer: boolean;
  blockedTaskCount: number;
  overdueTaskCount: number;
  dueTodayTaskCount: number;
  hasCurrentWeekReview: boolean;
  unreadNotificationCount?: number;
};

export type WorkspaceShellMetrics = {
  hasActiveTimer: boolean;
  timerState: "active" | "idle";
  blockedTaskCount: number;
  overdueTaskCount: number;
  dueTodayTaskCount: number;
  unreadNotificationCount: number;
  reviewMissing: boolean;
  reviewSignal: "missing" | "current";
  taskActionCount: number;
  totalActionCount: number;
  highestPrioritySignal: WorkspaceShellPrioritySignal;
};

/**
 * Request-scoped shell metrics result that distinguishes a verified zero from
 * an unavailable/degraded read.
 *
 * `getWorkspaceShellMetrics()` keeps its neutral-zero fallback for shell
 * consumers that must always render. Consumers that claim a *verified* clear
 * state (Home attention) must use this result form so they can show
 * "Attention status unavailable" instead of fabricating a healthy state.
 */
export type WorkspaceShellMetricsResult = {
  metrics: WorkspaceShellMetrics;
  available: boolean;
};

export type ShellIdentity = {
  id: string | null;
  name: string;
  email: string;
  initials: string;
};

type AuthenticatedUser = {
  id?: string | null;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
} | null;

function deriveShellIdentity(user: AuthenticatedUser): ShellIdentity {
  const email = user?.email ?? "";
  const metadata = user?.user_metadata ?? {};
  const fullName =
    typeof metadata.full_name === "string"
      ? metadata.full_name
      : typeof metadata.name === "string"
        ? metadata.name
        : "";
  const name = fullName.trim() || (email ? email.split("@")[0] : "Account");
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "EG";

  return { id: user?.id ?? null, name, email, initials };
}

const FALLBACK_WORKSPACE_SHELL_SNAPSHOT: WorkspaceShellMetricsSnapshot = {
  hasActiveTimer: false,
  blockedTaskCount: 0,
  overdueTaskCount: 0,
  dueTodayTaskCount: 0,
  hasCurrentWeekReview: true,
};

function toSafeCount(value: number | null | undefined) {
  return Math.max(0, value ?? 0);
}

function isNextDynamicServerError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    error.digest === "DYNAMIC_SERVER_USAGE"
  );
}

export function buildWorkspaceShellMetrics(
  snapshot: WorkspaceShellMetricsSnapshot,
): WorkspaceShellMetrics {
  const blockedTaskCount = toSafeCount(snapshot.blockedTaskCount);
  const overdueTaskCount = toSafeCount(snapshot.overdueTaskCount);
  const dueTodayTaskCount = toSafeCount(snapshot.dueTodayTaskCount);
  const unreadNotificationCount = toSafeCount(snapshot.unreadNotificationCount);
  const hasActiveTimer = Boolean(snapshot.hasActiveTimer);
  const reviewMissing = !snapshot.hasCurrentWeekReview;
  const taskActionCount = blockedTaskCount + overdueTaskCount + dueTodayTaskCount;

  let highestPrioritySignal: WorkspaceShellPrioritySignal = "clear";
  if (hasActiveTimer) {
    highestPrioritySignal = "active_timer";
  } else if (overdueTaskCount > 0) {
    highestPrioritySignal = "overdue";
  } else if (dueTodayTaskCount > 0) {
    highestPrioritySignal = "due_today";
  } else if (blockedTaskCount > 0) {
    highestPrioritySignal = "blocked";
  } else if (reviewMissing) {
    highestPrioritySignal = "review_missing";
  }

  return {
    hasActiveTimer,
    timerState: hasActiveTimer ? "active" : "idle",
    blockedTaskCount,
    overdueTaskCount,
    dueTodayTaskCount,
    unreadNotificationCount,
    reviewMissing,
    reviewSignal: reviewMissing ? "missing" : "current",
    taskActionCount,
    totalActionCount: taskActionCount + (hasActiveTimer ? 1 : 0) + (reviewMissing ? 1 : 0),
    highestPrioritySignal,
  };
}

async function getCountOrThrow(
  queryPromise: PromiseLike<{ count: number | null; error: { message: string } | null }>,
  message: string,
) {
  const { count, error } = await queryPromise;
  if (error) {
    throw new Error(message);
  }

  return count ?? 0;
}

async function getActiveTaskCountOrThrow(
  buildQuery: (includeArchiveFilter: boolean) => PromiseLike<{
    count: number | null;
    error: { message: string } | null;
  }>,
  message: string,
) {
  const result = await buildQuery(true);

  if (!result.error) {
    return result.count ?? 0;
  }

  return getCountOrThrow(buildQuery(false), message);
}

async function getUnreadNotificationCountOrZero(
  supabase: Awaited<ReturnType<typeof createClient>>,
) {
  const notificationClient =
    supabase as unknown as import("@supabase/supabase-js").SupabaseClient;
  const { count, error } = await notificationClient
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .is("read_at", null);

  return error ? 0 : count ?? 0;
}

async function getWorkspaceShellMetricsResultUncached(): Promise<WorkspaceShellMetricsResult> {
  try {
    const supabase = await createClient();
    const now = new Date();
    // The shell day boundary and the Weekly Review week must both derive from the
    // canonical Time Context, not the runtime's local/UTC date. Resolve the stored
    // timezone first; fall back to UTC if unauthenticated or on error. This keeps
    // the global overdue/due-today counts on the same day window as the Operator
    // Today plan, so the two visible "overdue" surfaces cannot disagree at
    // timezone/date edges.
    let localToday: string;
    let reviewWeek: ReturnType<typeof getWeekBounds> = null;
    try {
      const user = await getSessionUser();
      if (user) {
        const repo = await getRequestTimeContextRepository();
        const actor = createAuthenticatedActor(user.id);
        const tzResult = await repo.getTimezone(actor);
        const effectiveTz = tzResult.ok && tzResult.value ? tzResult.value : "UTC";
        localToday = getLocalDateInTimezone(now, effectiveTz);
        reviewWeek = getWeekBounds(localToday);
      } else {
        localToday = getLocalDateInTimezone(now, "UTC");
        reviewWeek = getWeekBounds(localToday);
      }
    } catch {
      localToday = getLocalDateInTimezone(now, "UTC");
      reviewWeek = getWeekBounds(localToday);
    }
    const today = localToday;
    if (!reviewWeek) {
      // Final fallback to previous logic if Time Context resolution failed.
      reviewWeek = getWeekBounds(getLocalDateInTimezone(now, "UTC"));
    }

    if (!reviewWeek) {
      throw new Error("Failed to resolve current review week.");
    }

    const [
      activeTimerResult,
      blockedTaskCount,
      overdueTaskCount,
      dueTodayTaskCount,
      currentWeekReviewResult,
      unreadNotificationCount,
    ] = await Promise.all([
      supabase
        .from("task_sessions")
        .select("id")
        .is("ended_at", null)
        .limit(1),
      getCountOrThrow(
        supabase
          .from("tasks")
          .select("id", { count: "exact", head: true })
          .eq("status", "blocked")
          .is("archived_at", null),
        "Failed to load blocked task count.",
      ),
      getActiveTaskCountOrThrow(
        (includeArchiveFilter) => {
          const query = supabase
            .from("tasks")
            .select("id", { count: "exact", head: true })
            .neq("status", "done")
            .lt("due_date", today);

          return includeArchiveFilter ? query.is("archived_at", null) : query;
        },
        "Failed to load overdue task count.",
      ),
      getActiveTaskCountOrThrow(
        (includeArchiveFilter) => {
          const query = supabase
            .from("tasks")
            .select("id", { count: "exact", head: true })
            .neq("status", "done")
            .eq("due_date", today);

          return includeArchiveFilter ? query.is("archived_at", null) : query;
        },
        "Failed to load due-today task count.",
      ),
      supabase
        .from("week_reviews")
        .select("id")
        .eq("week_start", reviewWeek.weekStart)
        .eq("week_end", reviewWeek.weekEnd)
        .limit(1),
      getUnreadNotificationCountOrZero(supabase),
    ]);

    if (activeTimerResult.error) {
      throw new Error(`Failed to load active timer state: ${activeTimerResult.error.message}`);
    }

    if (currentWeekReviewResult.error) {
      throw new Error(
        `Failed to load current review state: ${currentWeekReviewResult.error.message}`,
      );
    }

    return {
      metrics: buildWorkspaceShellMetrics({
        hasActiveTimer: Boolean(activeTimerResult.data?.length),
        blockedTaskCount,
        overdueTaskCount,
        dueTodayTaskCount,
        unreadNotificationCount,
        hasCurrentWeekReview: Boolean(currentWeekReviewResult.data?.length),
      }),
      available: true,
    };
  } catch (error) {
    if (isNextDynamicServerError(error)) {
      throw error;
    }

    console.warn("Workspace shell metrics unavailable; using neutral fallback.", error);
    return {
      metrics: buildWorkspaceShellMetrics(FALLBACK_WORKSPACE_SHELL_SNAPSHOT),
      available: false,
    };
  }
}

/**
 * Request-memoized shell metrics result shared by every consumer so the shell,
 * Today, and Home issue exactly one metrics query per request.
 */
export const getWorkspaceShellMetricsResult = cache(getWorkspaceShellMetricsResultUncached);

// Request-level memoization only — not cross-navigation persistence.
// See docs/ui-web-v2/SHELL-PERSISTENCE-EVALUATION.md for precise claims.

/**
 * Lightweight request-memoized overdue count for surfaces (like /today) that
 * only need the single global overdue number without running the full 6-query
 * shell metrics bundle (timer, blocked, due-today, week_reviews, notifications).
 */
export const getWorkspaceOverdueTaskCount = cache(async (): Promise<number> => {
  try {
    const supabase = await createClient();
    const user = await getSessionUser();
    const now = new Date();
    let today = getLocalDateInTimezone(now, "UTC");
    if (user?.id) {
      try {
        const tzRepo = await getRequestTimeContextRepository();
        const tzResult = await tzRepo.getTimezone(createAuthenticatedActor(user.id));
        if (tzResult.ok && tzResult.value) {
          today = getLocalDateInTimezone(now, tzResult.value);
        }
      } catch {
        // UTC fallback
      }
    }
    return await getActiveTaskCountOrThrow(
      (includeArchiveFilter) => {
        const query = supabase
          .from("tasks")
          .select("id", { count: "exact", head: true })
          .neq("status", "done")
          .lt("due_date", today);
        return includeArchiveFilter ? query.is("archived_at", null) : query;
      },
      "Failed to load overdue task count.",
    );
  } catch (error) {
    if (isNextDynamicServerError(error)) {
      throw error;
    }
    return 0;
  }
});

export async function getWorkspaceShellMetrics(): Promise<WorkspaceShellMetrics> {
  return (await getWorkspaceShellMetricsResult()).metrics;
}

/**
 * The verified authenticated user for the current request.
 *
 * Cached so shell metrics and shell identity share one verification round trip
 * instead of issuing a second `auth.getUser()` per render.
 */
export const getSessionUser = cache(
  async (): Promise<{ id: string; email?: string | null; user_metadata?: Record<string, unknown> | null } | null> => {
    try {
      // Delegates to the shared request-scoped verification so shell identity,
      // shell metrics and page services share one `auth.getUser()` round trip.
      return await getCurrentUser();
    } catch {
      return null;
    }
  },
);

/** Server-derived display identity for the workspace shell. */
export async function getShellIdentity(): Promise<ShellIdentity> {
  return deriveShellIdentity(await getSessionUser());
}
