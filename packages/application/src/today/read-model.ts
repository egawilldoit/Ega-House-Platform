import { getLocalDayWindow } from "@ega/domain";

import type { AuthenticatedActor } from "../auth/actor";
import { applicationFailure, applicationSuccess, type ApplicationResult } from "../shared/result";
import { resolveTimeContext, type TimeContextRepository } from "../shared/time-context";
import type { TodayReadPort } from "./ports";
import { buildTodayPlan, type TodayPlan } from "./plan";

import { buildTodayWorkBlockBudgets, type TodayWorkBlockBudgets } from "./budgets";
import { getDailySchedule, type DailySchedule, type TodayScheduleReader } from "./schedule";

export async function getTodayPlan(
  actor: AuthenticatedActor,
  port: TodayReadPort,
  timeContextRepository: TimeContextRepository,
  input: Readonly<{ date?: unknown; now?: Date; timezone?: unknown; scheduleRepository?: TodayScheduleReader }> = {},
): Promise<ApplicationResult<TodayPlan & { dailySchedule?: DailySchedule | null; budgets?: TodayWorkBlockBudgets | null }>> {
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) {
    return applicationFailure("Today date is invalid.");
  }
  const rawDate = String(input.date ?? "").trim();
  const requestedTimezone =
    typeof input.timezone === "string" ? input.timezone.trim() : null;

  const timeContextResult = await resolveTimeContext(actor, timeContextRepository, {
    requestedTimezone: requestedTimezone ?? undefined,
    now,
  });
  if (!timeContextResult.ok) {
    return applicationFailure("Unable to load Today right now.");
  }

  let today: string;
  if (rawDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      return applicationFailure("Today date is invalid.");
    }
    today = rawDate;
  } else {
    today = timeContextResult.data.localDate;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    return applicationFailure("Today date is invalid.");
  }

  const nowIso = now.toISOString();
  let windowStartIso: string;
  let windowEndIso: string;
  try {
    const effective = timeContextResult.data.timezone;
    const dayWindow = getLocalDayWindow(effective, today);
    windowStartIso = dayWindow.startUtcIso;
    windowEndIso = dayWindow.endUtcIso;
  } catch {
    return applicationFailure("Today date is invalid.");
  }

  const [selectedResult, pinnedResult, inProgressResult, timerResult, scheduleResult] = await Promise.all([
    port.listSelectedTasks(actor, { today, windowStartIso, windowEndIso }),
    port.listPinnedSuggestions(actor, { limit: 80 }),
    port.listInProgressSuggestions(actor, { limit: 80 }),
    port.getTodayTimerSnapshot(actor, {
      nowIso, windowStartIso, ...(input.scheduleRepository ? { includeAttribution: true, windowEndIso } : {}),
    }),
    input.scheduleRepository && getDailySchedule(actor, input.scheduleRepository, {
      date: today, timezone: timeContextResult.data.timezone,
    }),
  ]);

  if (!selectedResult.ok) return applicationFailure("Unable to load Today right now.");
  if (!pinnedResult.ok || !inProgressResult.ok) {
    return applicationFailure("Unable to load Today suggestions right now.");
  }

  const timerSnapshot = timerResult.ok
    ? timerResult.value
    : { activeTimer: null, trackedTodaySeconds: 0 };

  const plan = buildTodayPlan({
    today,
    selectedRows: selectedResult.value,
    pinnedRows: pinnedResult.value,
    inProgressRows: inProgressResult.value,
    activeTimer: timerSnapshot.activeTimer,
    timerStatus: timerResult.ok ? "ok" : "unavailable",
    trackedTodaySeconds: timerSnapshot.trackedTodaySeconds,
  });
  if (!input.scheduleRepository) return applicationSuccess(plan);
  const dailySchedule = scheduleResult && scheduleResult.ok ? scheduleResult.data : null;
  const execution = timerResult.ok ? timerResult.value.workBlockExecution : undefined;
  const budgets = dailySchedule?.blocks.length && execution
    ? buildTodayWorkBlockBudgets(dailySchedule.blocks, execution, timerSnapshot.trackedTodaySeconds)
    : null;
  return applicationSuccess({ ...plan, dailySchedule, budgets });
}
