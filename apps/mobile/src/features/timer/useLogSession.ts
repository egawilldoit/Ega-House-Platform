import { useMutation } from "@tanstack/react-query";
import type {
  LogTimerSessionInput,
  LogTimerSessionResponse,
} from "@ega/contracts/mobile";

import { syncTracking } from "../../background/trackingSync";
import { getApiClient, unwrapApiResult } from "../../lib/api";
import { queryClient } from "../../lib/query-client";

export function useLogSession() {
  return useMutation({
    mutationFn: async (input: LogTimerSessionInput): Promise<LogTimerSessionResponse> =>
      unwrapApiResult(await getApiClient().timer.logSession(input)),
    retry: 0,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["timer"] }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      ]);
      await syncTracking();
    },
  });
}
