"use client";

import { useSyncExternalStore } from "react";

import {
  getDisplayTimezone,
  subscribeDisplayTimezone,
} from "@/lib/presentation-format";

/**
 * Subscribes to the module-level display timezone seeded by the server layout
 * (`DisplayTimezoneBootstrap`). Hydration-safe (`UTC` on SSR and first pass)
 * with zero client fetches and zero per-focus request storms.
 */
export function useDisplayTimezone(): string {
  return useSyncExternalStore(
    subscribeDisplayTimezone,
    getDisplayTimezone,
    getDisplayTimezone,
  );
}
