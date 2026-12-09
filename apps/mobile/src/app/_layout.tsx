import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import * as Linking from "expo-linking";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { addTimerDismissListener, addTimerStopListener } from "../../modules/ega-timer-notification";
import { timerStopSessionId } from "../lib/deep-link";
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
  useEffect(() => {
    if (!url || status !== "authenticated") return;
    const stopSessionId = timerStopSessionId(Linking.parse(url));
    if (stopSessionId) {
      void handleNotificationStopAction(stopSessionId);
    }
  }, [url, status]);

  useEffect(() => {
    if (status === "loading") return;
    const onSignIn = segments[0] === "sign-in";
    if (status === "anonymous" && !onSignIn) {
      router.replace("/sign-in");
    } else if (status === "authenticated" && onSignIn) {
      router.replace("/(tabs)");
    }
  }, [status, segments, router]);

  // Mounted on every authenticated tab so foreground refetch can reconcile
  // the active timer and retry a persisted pending stop.
  return status === "authenticated" ? (
    <>
      <TimerReconciler />
      <OutboxFlusher />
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
