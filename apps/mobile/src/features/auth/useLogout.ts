import { useMutation } from "@tanstack/react-query";

import { getApiClient } from "../../lib/api";
import { clearAllMobileCaches } from "../../lib/query-client";
import { clearSession } from "../../lib/session";
import { getInstallationId } from "../notifications/pushRegistration";
import { timerNotificationService } from "../notifications/timerNotificationService";

/**
 * Local logout always completes: remote unregister/logout are best effort,
 * then tokens, query caches, and the timer notification are cleared.
 */
export function useLogout() {
  return useMutation({
    mutationFn: async (): Promise<void> => {
      const installationId = await getInstallationId();
      try {
        await getApiClient().notifications.unregisterDevice(installationId);
        await getApiClient().auth.logout();
      } catch {
        // Offline or already-expired session: continue with local cleanup.
      }

      await clearSession();
      await clearAllMobileCaches();
      await timerNotificationService.dismiss();
    },
    retry: 0,
  });
}
