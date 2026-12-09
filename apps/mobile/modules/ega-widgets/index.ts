import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

export type EgaWidgetsNativeModule = {
  setWidgetSnapshot(snapshotJson: string): void;
  clearWidgetSnapshot(): void;
  requestPinWidget(): boolean;
};

/**
 * Local Expo module for the Android home-screen widget. Optional on purpose:
 * iOS, web, Expo Go, and unit tests have no Android native module, so every
 * call is a safe no-op there. The widget itself renders from a display-only
 * snapshot in SharedPreferences; no React Native runtime stays awake for it.
 */
const EgaWidgets =
  Platform.OS === "android"
    ? requireOptionalNativeModule<EgaWidgetsNativeModule>("EgaWidgets")
    : null;

export function setWidgetSnapshot(snapshotJson: string): void {
  EgaWidgets?.setWidgetSnapshot(snapshotJson);
}

export function clearWidgetSnapshot(): void {
  EgaWidgets?.clearWidgetSnapshot();
}

export function requestPinWidget(): boolean {
  return EgaWidgets?.requestPinWidget() ?? false;
}

export default EgaWidgets;
