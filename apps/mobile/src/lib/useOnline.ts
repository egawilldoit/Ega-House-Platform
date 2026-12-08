import { onlineManager } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

function subscribeToOnline(onChange: () => void): () => void {
  return onlineManager.subscribe(onChange);
}

/** Reactive connectivity for UI; TanStack owns the actual network state. */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribeToOnline,
    () => onlineManager.isOnline(),
    () => true,
  );
}
