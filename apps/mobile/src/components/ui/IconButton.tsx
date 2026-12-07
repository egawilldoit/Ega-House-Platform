import type { ReactNode } from "react";
import { Pressable, StyleSheet } from "react-native";

import { MIN_TOUCH_TARGET, useTheme } from "../../theme/tokens";

export function IconButton({
  children,
  accessibilityLabel,
  disabled,
  onPress,
}: {
  children: ReactNode;
  accessibilityLabel: string;
  disabled?: boolean;
  onPress?: () => void;
}) {
  const { colors, radius } = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          borderRadius: radius.sm,
          backgroundColor: pressed ? colors.subtle : "transparent",
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
});
