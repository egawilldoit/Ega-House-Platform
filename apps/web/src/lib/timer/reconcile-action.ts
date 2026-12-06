"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/services/auth-service";
import { getActiveTimerSession } from "@/lib/services/timer-service";

import type {
  TimerReconcileResult,
  TimerReconcileSurface,
} from "./reconcile-contract";

const UNAUTHENTICATED_MESSAGE =
  "Your session expired. Sign in again to sync the timer.";
const UNAVAILABLE_MESSAGE =
  "Could not confirm the timer state with the server. Showing the last synced state.";

function unavailable(): TimerReconcileResult {
  return { ok: false, reason: "unavailable", message: UNAVAILABLE_MESSAGE };
}

/**
 * Verified reconcile for the PWA timer surfaces.
 *
 * Uses the single lightweight `getActiveTimerSession()` read for both `/today`
 * and `/timer` instead of loading the full timer workspace twice (once here
 * and a second time when `revalidatePath("/timer")` re-renders the page).
 */
export async function reconcileTimerSurface(
  surface: TimerReconcileSurface,
): Promise<TimerReconcileResult> {
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return {
      ok: false,
      reason: "unauthenticated",
      message: UNAUTHENTICATED_MESSAGE,
    };
  }

  // Accept only the two known surfaces; arbitrary paths are not a contract.
  const target: TimerReconcileSurface = surface === "today" ? "today" : "timer";
  const path = target === "today" ? "/today" : "/timer";

  try {
    const { data, errorMessage } = await getActiveTimerSession();
    if (errorMessage) {
      return unavailable();
    }
    revalidatePath(path);
    return {
      ok: true,
      syncedAt: new Date().toISOString(),
      activeSessionId: data?.sessionId ?? null,
    };
  } catch {
    return unavailable();
  }
}
