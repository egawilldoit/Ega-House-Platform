import type { ReactNode } from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";

import { MIN_TOUCH_TARGET, useTheme } from "../../theme/tokens";
import { Press, type PressHaptic } from "./Press";

export function IconButton({
  children,
  accessibilityLabel,
  disabled,
  onPress,
  tone = "plain",
  size = MIN_TOUCH_TARGET,
  haptic = "selection",
  style,
}: {
  children: ReactNode;
  accessibilityLabel: string;
  disabled?: boolean;
  onPress?: () => void;
  /** `danger` renders a soft circular Stop control. */
  tone?: "plain" | "danger";
  size?: number;
  haptic?: PressHaptic;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, radius } = useTheme();
  const danger = tone === "danger";

  return (
    <Press
      haptic={haptic}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.base,
        {
          width: size,
          height: size,
          borderRadius: danger ? radius.pill : radius.sm,
          backgroundColor: danger ? colors.dangerSoft : "transparent",
        },
        style,
      ]}
    >
      {children}
    </Press>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: "center",
    justifyContent: "center",
  },
});
