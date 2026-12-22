import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { getApiClient, unwrapApiResult } from "../../lib/api";
import {
  ACTIVE_TIMER_CHANNEL_ID,
  REMINDERS_CHANNEL_ID,
  TRACKING_ACTION_CONTINUE,
  TRACKING_ACTION_NOT_TODAY,
  TRACKING_NUDGE_CATEGORY_ID,
  TRACKING_NUDGES_CHANNEL_ID,
} from "./channels";

export {
  ACTIVE_TIMER_CHANNEL_ID,
  REMINDERS_CHANNEL_ID,
  TRACKING_NUDGES_CHANNEL_ID,
};

export const INSTALLATION_ID_KEY = "ega.mobile.installation-id.v1";

/** Stable per-install identity, independent of the push token. */
export async function getInstallationId(): Promise<string> {
  const existing = await AsyncStorage.getItem(INSTALLATION_ID_KEY);
  if (existing) return existing;

  const created = `android-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  await AsyncStorage.setItem(INSTALLATION_ID_KEY, created);
  return created;
}

async function ensureAndroidChannels(): Promise<void> {
  // Keep in sync with the native ega_active_timer_v2 channel definition.
  await Notifications.setNotificationChannelAsync(ACTIVE_TIMER_CHANNEL_ID, {
    name: "Active timer",
    importance: Notifications.AndroidImportance.DEFAULT,
    sound: null,
    enableVibrate: false,
    showBadge: false,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  await Notifications.setNotificationChannelAsync(REMINDERS_CHANNEL_ID, {
    name: "Reminders",
    importance: Notifications.AndroidImportance.HIGH,
  });
  await Notifications.setNotificationChannelAsync(TRACKING_NUDGES_CHANNEL_ID, {
    name: "Tracking reminders",
    importance: Notifications.AndroidImportance.HIGH,
  });
}

async function ensureTrackingCategory(): Promise<void> {
  await Notifications.setNotificationCategoryAsync(TRACKING_NUDGE_CATEGORY_ID, [
    {
      identifier: TRACKING_ACTION_CONTINUE,
      buttonTitle: "Continue",
      options: { opensAppToForeground: true },
    },
    {
      identifier: TRACKING_ACTION_NOT_TODAY,
      buttonTitle: "Not today",
      options: { opensAppToForeground: true },
    },
  ]);
}

/** Channels and action category must exist before scheduling or asking. */
export async function ensureAndroidNotificationSetup(): Promise<void> {
  await ensureAndroidChannels();
  await ensureTrackingCategory();
}

/**
 * Best effort: permission denial, missing Firebase, or a network failure never
 * crashes the app and never prevents channels or local scheduled reminders.
 */
export async function registerForPushNotifications(): Promise<void> {
  if (Platform.OS !== "android") return;

  try {
    // Channels must exist before Android asks for POST_NOTIFICATIONS.
    await ensureAndroidNotificationSetup();
  } catch {
    // Keep going: permission and local notifications do not depend on setup.
  }

  try {
    const permissions = await Notifications.requestPermissionsAsync();
    if (!permissions.granted) return;
  } catch {
    return;
  }

  try {
    const token = await Notifications.getDevicePushTokenAsync();
    const installationId = await getInstallationId();
    await unwrapApiResult(
      await getApiClient().notifications.registerDevice({
        installationId,
        platform: "android",
        provider: "fcm",
        providerToken: String(token.data),
      }),
    );
  } catch {
    // No Firebase or offline: local notifications are the delivery path.
  }
}
