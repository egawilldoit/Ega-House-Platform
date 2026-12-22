import { useCallback, useState } from "react";

/**
 * Spinner state for a pull gesture only. `isRefetching` is also true for live
 * background refreshes, which must not move the list.
 */
export function usePullRefresh(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void refetch().finally(() => setRefreshing(false));
  }, [refetch]);
  return { refreshing, onRefresh };
}
