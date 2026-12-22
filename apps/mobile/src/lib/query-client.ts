import AsyncStorage from "@react-native-async-storage/async-storage";
import { focusManager, onlineManager, QueryClient } from "@tanstack/react-query";
import type { Persister } from "@tanstack/react-query-persist-client";
import * as Network from "expo-network";
import { AppState, Platform } from "react-native";

import { clearSession } from "./session";
import { clearOutbox } from "./outbox";

export const QUERY_CACHE_KEY = "ega.mobile.query-cache.v1";
export const QUERY_CACHE_MAX_AGE = 24 * 60 * 60 * 1000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Returning to the app must show browser changes, however fresh the cache.
      refetchOnWindowFocus: "always",
      gcTime: QUERY_CACHE_MAX_AGE,
      retry: 2,
    },
    mutations: {
      // A retried mutation can duplicate a server-side write.
      retry: 0,
    },
  },
});

/** AsyncStorage-backed persister; no extra persister package required. */
export const asyncStoragePersister: Persister = {
  async persistClient(persistedClient) {
    await AsyncStorage.setItem(QUERY_CACHE_KEY, JSON.stringify(persistedClient));
  },
  async restoreClient() {
    const raw = await AsyncStorage.getItem(QUERY_CACHE_KEY);
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as Awaited<ReturnType<Persister["restoreClient"]>>;
    } catch {
      return undefined;
    }
  },
  async removeClient() {
    await AsyncStorage.removeItem(QUERY_CACHE_KEY);
  },
};

export const persistOptions = {
  persister: asyncStoragePersister,
  maxAge: QUERY_CACHE_MAX_AGE,
};

/** expo-network drives TanStack's online state on device. Returns cleanup. */
export function configureOnlineManager(): () => void {
  onlineManager.setEventListener((setOnline) => {
    const update = (state: Network.NetworkState | Network.NetworkStateEvent) => {
      setOnline(Boolean(state.isConnected && state.isInternetReachable !== false));
    };
    void Network.getNetworkStateAsync().then(update).catch(() => setOnline(false));
    const subscription = Network.addNetworkStateListener(update);
    return () => subscription.remove();
  });

  return () => {
    onlineManager.setEventListener(() => () => {});
  };
}

/** AppState drives refetch-on-foreground. Returns cleanup. */
export function configureFocusManager(): () => void {
  focusManager.setEventListener((setFocused) => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (Platform.OS !== "web") setFocused(state === "active");
    });
    return () => subscription.remove();
  });

  return () => {
    focusManager.setEventListener(() => () => {});
  };
}

/** Drop in-memory queries and the AsyncStorage-persisted cache. */
export async function clearQueryCaches(): Promise<void> {
  queryClient.clear();
  await AsyncStorage.removeItem(QUERY_CACHE_KEY);
}

/** Drop query caches, the capture outbox, the widget snapshot, and both tokens. */
export async function clearAllMobileCaches(): Promise<void> {
  // Widget clearing is best-effort: a native-module failure must never block
  // token and cache removal during logout.
  const clearWidget = async (): Promise<void> => {
    try {
      const { clearWidgetSnapshot } = await import("../../modules/ega-widgets");
      clearWidgetSnapshot();
    } catch {
      // No widget module on this platform/build: nothing to wipe.
    }
  };
  await Promise.all([clearQueryCaches(), clearOutbox(), clearSession(), clearWidget()]);
}
