import { useQuery } from "@tanstack/react-query";
import type { TimerSessionListResponse } from "@ega/contracts/mobile";
import { DEFAULT_WORK_SCHEDULE, getTrackingDay } from "@ega/domain/tracking";

import { getApiClient, unwrapApiResult } from "../../lib/api";
import { getDeviceTimezone, getTrackingSettings } from "./settings";
import { buildTodayTrackingView } from "./today";

export const TRACKING_SETTINGS_QUERY_KEY = ["tracking", "settings"] as const;

export function todaySessionsQueryKey(date: string) {
  return ["timer", "sessions", date] as const;
}

/** Today's sessions, local work-day gaps, and tracking settings for the Timer screen. */
export function useTodayTracking() {
  const timezone = getDeviceTimezone();
  const now = new Date();
  const day = getTrackingDay(now, timezone);

  const sessionsQuery = useQuery({
    queryKey: todaySessionsQueryKey(day.date),
    queryFn: async (): Promise<TimerSessionListResponse> =>
      unwrapApiResult(
        await getApiClient().timer.sessions(day.startIso, day.endIso),
      ),
    staleTime: 5_000,
    refetchOnWindowFocus: true,
  });

  const settingsQuery = useQuery({
    queryKey: TRACKING_SETTINGS_QUERY_KEY,
    queryFn: getTrackingSettings,
    staleTime: 30_000,
  });

  const view = buildTodayTrackingView({
    now,
    timezone,
    schedule: settingsQuery.data?.schedule ?? DEFAULT_WORK_SCHEDULE,
    sessions: sessionsQuery.data?.sessions ?? [],
    mutedDate: settingsQuery.data?.mutedDate ?? null,
  });

  return { timezone, view, sessionsQuery, settingsQuery };
}
