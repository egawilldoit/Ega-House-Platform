import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { getApiClient, unwrapApiResult } from "../../lib/api";

export const INSTALLATION_ID_KEY = "ega.mobile.installation-id.v1";
export const ACTIVE_TIMER_CHANNEL_ID = "ega_active_timer";
export const REMINDERS_CHANNEL_ID = "ega_reminders";

/** Stable per-install identity, independent of the push token. */
export async function getInstallationId(): Promise<string> {
  const existing = await AsyncStorage.getItem(INSTALLATION_ID_KEY);
  if (existing) return existing;

  const created = `android-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  await AsyncStorage.setItem(INSTALLATION_ID_KEY, created);
  return created;
}

async function ensureAndroidChannels(): Promise<void> {
  await Notifications.setNotificationChannelAsync(ACTIVE_TIMER_CHANNEL_ID, {
    name: "Active timer",
    importance: Notifications.AndroidImportance.LOW,
    sound: null,
    enableVibrate: false,
    showBadge: false,
  });
  await Notifications.setNotificationChannelAsync(REMINDERS_CHANNEL_ID, {
    name: "Reminders",
    importance: Notifications.AndroidImportance.HIGH,
  });
}

/** Best effort: permission denial or a network failure never crashes the app. */
export async function registerForPushNotifications(): Promise<void> {
  if (Platform.OS !== "android") return;

  try {
    // Channels must exist before Android asks for POST_NOTIFICATIONS.
    await ensureAndroidChannels();
    const permissions = await Notifications.requestPermissionsAsync();
    if (!permissions.granted) return;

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
  } catch (error) {
    console.warn("Push registration failed", error);
  }
}
