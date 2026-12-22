"use client";

import { useSyncExternalStore } from "react";

import {
  DEFAULT_WEB_TRACKING_SETTINGS,
  WEB_TRACKING_SETTINGS_STORAGE_KEY,
  normalizeWebTrackingSettings,
  parseWebTrackingSettings,
  serializeWebTrackingSettings,
  type WebTrackingSettings,
} from "./settings";

const listeners = new Set<() => void>();
let storageUnavailable = false;
let memoryRaw: string | null = null;
let cachedRaw: string | null | undefined;
let cachedSnapshot: WebTrackingSettings = DEFAULT_WEB_TRACKING_SETTINGS;

function readRaw(): string | null {
  if (typeof window === "undefined" || storageUnavailable) {
    return memoryRaw;
  }
  try {
    return window.localStorage.getItem(WEB_TRACKING_SETTINGS_STORAGE_KEY);
  } catch {
    storageUnavailable = true;
    return memoryRaw;
  }
}

function getSnapshot(): WebTrackingSettings {
  const raw = readRaw();
  if (raw === cachedRaw) return cachedSnapshot;
  cachedRaw = raw;
  cachedSnapshot = parseWebTrackingSettings(raw);
  return cachedSnapshot;
}

function getServerSnapshot(): WebTrackingSettings {
  return DEFAULT_WEB_TRACKING_SETTINGS;
}

function notify() {
  for (const listener of [...listeners]) {
    listener();
  }
}

function handleStorage(event: StorageEvent) {
  if (event.key === null || event.key === WEB_TRACKING_SETTINGS_STORAGE_KEY) {
    notify();
  }
}

function subscribeToSettings(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("storage", handleStorage);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", handleStorage);
    }
  };
}

/** Read the current settings outside React, for event handlers and tests. */
export function getWebTrackingSettingsSnapshot(): WebTrackingSettings {
  return getSnapshot();
}

/** Merge a patch into the stored settings and notify every subscribed tab. */
export function updateWebTrackingSettings(
  patch: Partial<WebTrackingSettings>,
): WebTrackingSettings {
  const current = getSnapshot();
  const next = normalizeWebTrackingSettings({ ...current, ...patch });
  const serialized = serializeWebTrackingSettings(next);
  memoryRaw = serialized;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(WEB_TRACKING_SETTINGS_STORAGE_KEY, serialized);
      storageUnavailable = false;
    } catch {
      storageUnavailable = true;
    }
  }
  cachedRaw = readRaw();
  cachedSnapshot = next;
  notify();
  return next;
}

/**
 * Reactive browser tracking settings. Server render and hydration share the
 * default snapshot, then React switches to the stored values after hydration,
 * so markup can never mismatch what localStorage holds.
 */
export function useWebTrackingSettings(): WebTrackingSettings {
  return useSyncExternalStore(
    subscribeToSettings,
    getSnapshot,
    getServerSnapshot,
  );
}
