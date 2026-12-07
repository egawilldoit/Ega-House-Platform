import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import {
  configureFocusManager,
  configureOnlineManager,
  persistOptions,
  queryClient,
} from "../lib/query-client";
import { getAccessToken, subscribeSessionChange } from "../lib/session";
import { ThemeProvider } from "../theme/ThemeProvider";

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
    if (status === "loading") return;
    const onSignIn = segments[0] === "sign-in";
    if (status === "anonymous" && !onSignIn) {
      router.replace("/sign-in");
    } else if (status === "authenticated" && onSignIn) {
      router.replace("/(tabs)");
    }
  }, [status, segments, router]);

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
