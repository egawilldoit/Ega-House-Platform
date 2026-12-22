import { useRouter } from "expo-router";
import { useEffect } from "react";

import { syncTracking } from "../../background/trackingSync";
import { continueLastTask } from "../timer/continueLastTask";
import {
  handleTrackingNotificationResponse,
  type TrackingNotificationResponse,
} from "./trackingResponseHandler";

function responseKey(response: TrackingNotificationResponse): string {
  return [
    response.notification.request.identifier ?? "",
    response.actionIdentifier,
    response.notification.date ?? "",
  ].join("|");
}

/**
 * Mounted for authenticated sessions: handles live notification taps and the
 * cold-start last response exactly once, clearing the stored response.
 */
export function useTrackingResponses(): void {
  const router = useRouter();

  useEffect(() => {
    let disposed = false;
    let removeSubscription: (() => void) | null = null;
    let chain: Promise<void> = Promise.resolve();
    let phase: "init" | "ready" = "init";
    const liveDuringInit = new Set<string>();
    let coldKey: string | null = null;
    let coldHandled = false;
    let skipColdDuplicate = false;

    const enqueue = (response: TrackingNotificationResponse) => {
      chain = chain
        .then(() =>
          handleTrackingNotificationResponse(response, {
            navigateTimer: () => router.replace("/(tabs)/timer"),
            navigateTasks: () => router.replace("/(tabs)"),
            continueLastTask,
            muteToday: async () => {
              const [{ updateTrackingSettings, getDeviceTimezone }, { getTrackingDay }] =
                await Promise.all([
                  import("../tracking/settings"),
                  import("@ega/domain/tracking"),
                ]);
              const date = getTrackingDay(new Date(), getDeviceTimezone()).date;
              await updateTrackingSettings({ mutedDate: date });
            },
            syncTracking,
          }),
        )
        .catch(() => {});
    };

    const onResponse = (response: TrackingNotificationResponse) => {
      const key = responseKey(response);
      if (phase === "init") {
        if (coldHandled && key === coldKey) return;
        liveDuringInit.add(key);
        enqueue(response);
        return;
      }
      if (skipColdDuplicate) {
        skipColdDuplicate = false;
        if (key === coldKey) return;
      }
      enqueue(response);
    };

    void (async () => {
      const Notifications = await import("expo-notifications").catch(() => null);
      if (disposed || Notifications === null) return;

      try {
        const subscription =
          Notifications.addNotificationResponseReceivedListener(onResponse);
        removeSubscription = () => subscription.remove();

        const last = await Notifications.getLastNotificationResponseAsync();
        if (disposed) return;
        if (last) {
          const key = responseKey(last);
          coldKey = key;
          if (!liveDuringInit.has(key)) {
            coldHandled = true;
            enqueue(last);
          }
          await chain;
          try {
            await Notifications.clearLastNotificationResponseAsync();
          } catch {
            // Nothing else to clear on unsupported platforms.
          }
          skipColdDuplicate = coldHandled;
        }
      } catch {
        // Web/iOS/tests: no native notification responses.
      }
      phase = "ready";
    })();

    return () => {
      disposed = true;
      removeSubscription?.();
    };
  }, [router]);
}
