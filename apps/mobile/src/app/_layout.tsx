import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import * as Linking from "expo-linking";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { addTimerDismissListener, addTimerStopListener } from "../../modules/ega-timer-notification";
import { parseWidgetDeepLink, timerStopSessionId } from "../lib/deep-link";
import {
  configureFocusManager,
  configureOnlineManager,
  persistOptions,
  queryClient,
} from "../lib/query-client";
import { getAccessToken, subscribeSessionChange } from "../lib/session";
import { ThemeProvider } from "../theme/ThemeProvider";
import { handleNotificationStopAction, markNotificationDismissed } from "../features/notifications/timerNotificationService";
import { registerForPushNotifications } from "../features/notifications/pushRegistration";
import { OutboxFlusher } from "../features/outbox/OutboxFlusher";
import { WidgetSyncer } from "../features/widgets/WidgetSyncer";
import { useTimerReconciliation } from "../features/timer/useTimer";

type AuthStatus = "loading" | "authenticated" | "anonymous";

/** Redirect gate only; real credential exchange arrives with Phase 2. */
function AuthGate() {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    let active = true;
    getAccessToken()
      .then((token) => {
        if (active) setStatus(token ? "authenticated" : "anonymous");
      })
      .catch(() => {
        if (active) setStatus("anonymous");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () =>
      subscribeSessionChange((event) => {
        setStatus(event.reason === "signed-in" ? "authenticated" : "anonymous");
      }),
    [],
  );

  useEffect(() => {
    if (status !== "authenticated") return;
    void registerForPushNotifications();
    const removeStop = addTimerStopListener((sessionId) => {
      void handleNotificationStopAction(sessionId);
    });
    const removeDismiss = addTimerDismissListener((sessionId) => {
      markNotificationDismissed(sessionId);
    });
    return () => {
      removeStop();
      removeDismiss();
    };
  }, [status]);

  const url = Linking.useURL();
  const handledUrlRef = useRef<string | null>(null);

  const handleDeepLinkUrl = useCallback(
    (incomingUrl: string) => {
      const parsed = Linking.parse(incomingUrl);
      const stopSessionId = timerStopSessionId(parsed);
      if (stopSessionId) {
        void handleNotificationStopAction(stopSessionId);
        return;
      }

      const widgetLink = parseWidgetDeepLink(parsed);
      if (!widgetLink) return;
      const compose = String(Date.now());
      switch (widgetLink.kind) {
        case "open-tasks":
          router.replace("/(tabs)");
          break;
        case "create-task":
          router.replace({ pathname: "/(tabs)", params: { compose } });
          break;
        case "create-note":
          router.replace({ pathname: "/(tabs)/notes", params: { compose } });
          break;
        case "open-timer":
          router.replace("/(tabs)/timer");
          break;
      }
    },
    [router],
  );

  // Initial/current URL from useURL, deduped so re-renders don't re-fire it.
  useEffect(() => {
    if (!url || status !== "authenticated") return;
    if (handledUrlRef.current === url) return;
    handledUrlRef.current = url;
    handleDeepLinkUrl(url);
  }, [url, status, handleDeepLinkUrl]);

  // Repeat widget taps while the app is running: useURL state bails out when
  // the URL string is unchanged, but each tap still delivers a fresh event.
  useEffect(() => {
    if (status !== "authenticated") return;
    const subscription = Linking.addEventListener("url", (event) => {
      handledUrlRef.current = event.url;
      handleDeepLinkUrl(event.url);
    });
    return () => subscription.remove();
  }, [status, handleDeepLinkUrl]);

  useEffect(() => {
    if (status === "loading") return;
    const onSignIn = segments[0] === "sign-in";
    // A widget deep link landing on the sign-in route already navigated with
    // its compose nonce; don't overwrite it with a bare tabs redirect. Only
    // authenticated sessions navigate that way — an anonymous session tapped
    // from the widget must still be sent to sign-in below.
    const hasWidgetLink =
      status === "authenticated" &&
      url !== null &&
      parseWidgetDeepLink(Linking.parse(url)) !== null;
    if (hasWidgetLink) return;
    if (status === "anonymous" && !onSignIn) {
      router.replace("/sign-in");
    } else if (status === "authenticated" && onSignIn) {
      router.replace("/(tabs)");
    }
  }, [status, segments, router, url]);

  // Mounted on every authenticated tab so foreground refetch can reconcile
  // the active timer and retry a persisted pending stop.
  return status === "authenticated" ? (
    <>
      <TimerReconciler />
      <OutboxFlusher />
      <WidgetSyncer />
    </>
  ) : null;
}

function TimerReconciler() {
  useTimerReconciliation();
  return null;
}

export default function RootLayout() {
  useEffect(() => {
    const stopOnline = configureOnlineManager();
    const stopFocus = configureFocusManager();
    return () => {
      stopOnline();
      stopFocus();
    };
  }, []);

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
          <StatusBar style="auto" />
          <AuthGate />
          <Stack screenOptions={{ headerShown: false }} />
        </PersistQueryClientProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
