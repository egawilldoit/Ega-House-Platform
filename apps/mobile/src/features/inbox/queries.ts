import { useQuery } from "@tanstack/react-query";
import type { InboxListResponse } from "@ega/contracts/inbox";

import { getApiClient, unwrapApiResult } from "../../lib/api";
import { SECONDARY_REFRESH_MS } from "../../lib/live-refresh";

export const INBOX_QUERY_KEY = ["inbox"] as const;
export const INBOX_STALE_TIME = 30_000;

export type InboxView = "active" | "archived";

export function inboxQueryKey(view: InboxView, search = "") {
  return [...INBOX_QUERY_KEY, view, search.trim()] as const;
}

export function useInboxItems(view: InboxView, search?: string) {
  const normalized = search?.trim() ?? "";

  return useQuery({
    queryKey: inboxQueryKey(view, normalized),
    queryFn: async (): Promise<InboxListResponse> =>
      unwrapApiResult(
        await getApiClient().inbox.list({
          view,
          search: normalized || undefined,
        }),
      ),
    staleTime: INBOX_STALE_TIME,
    refetchInterval: SECONDARY_REFRESH_MS,
  });
}
