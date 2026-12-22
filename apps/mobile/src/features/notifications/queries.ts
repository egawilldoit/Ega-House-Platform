import { useMutation, useQuery } from "@tanstack/react-query";

import { getApiClient, unwrapApiResult } from "../../lib/api";
import { SECONDARY_REFRESH_MS } from "../../lib/live-refresh";
import { queryClient } from "../../lib/query-client";

export const NOTIFICATIONS_QUERY_KEY = ["notifications"] as const;

async function invalidateNotifications(): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_QUERY_KEY });
}

export function useNotifications() {
  return useQuery({
    queryKey: [...NOTIFICATIONS_QUERY_KEY, "list"],
    queryFn: async () => unwrapApiResult(await getApiClient().notifications.list({ limit: 50 })),
    staleTime: 30_000,
    refetchInterval: SECONDARY_REFRESH_MS,
  });
}

export function useUnreadCount() {
  return useQuery({
    queryKey: [...NOTIFICATIONS_QUERY_KEY, "unread"],
    queryFn: async () => unwrapApiResult(await getApiClient().notifications.unreadCount()),
    staleTime: 30_000,
    refetchInterval: SECONDARY_REFRESH_MS,
  });
}

export function useMarkRead() {
  return useMutation({
    mutationFn: async (notificationId: string) =>
      unwrapApiResult(await getApiClient().notifications.markRead(notificationId)),
    retry: 0,
    onSettled: invalidateNotifications,
  });
}

export function useMarkAllRead() {
  return useMutation({
    mutationFn: async () => unwrapApiResult(await getApiClient().notifications.markAllRead()),
    retry: 0,
    onSettled: invalidateNotifications,
  });
}
