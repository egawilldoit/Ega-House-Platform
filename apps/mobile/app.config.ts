import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "EGA House",
  slug: "ega-house",
  version: "0.1.0",
  orientation: "portrait",
  scheme: "egahouse",
  userInterfaceStyle: "automatic",
  icon: "./assets/icon.png",
  ios: {
    supportsTablet: true,
  },
  android: {
    package: "com.egahouse.mobile",
    adaptiveIcon: {
      backgroundColor: "#ffffff",
      foregroundImage: "./assets/android-icon-foreground.png",
      backgroundImage: "./assets/android-icon-background.png",
      monochromeImage: "./assets/android-icon-monochrome.png",
    },
    predictiveBackGestureEnabled: false,
    permissions: [
      "POST_NOTIFICATIONS",
      // Reminders are local alarms. Without these Android may deliver them late.
      // USE_EXACT_ALARM (13+) needs no prompt; SCHEDULE_EXACT_ALARM covers 12.
      "USE_EXACT_ALARM",
      "SCHEDULE_EXACT_ALARM",
    ],
  },
  plugins: [
    "expo-router",
    ["expo-secure-store", { configureAndroidBackup: true }],
    "expo-notifications",
    "expo-background-task",
  ],
};

export default config;
