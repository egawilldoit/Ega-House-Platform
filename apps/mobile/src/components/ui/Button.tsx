import {
  Pressable,
  StyleSheet,
  type PressableProps,
  type PressableStateCallbackType,
} from "react-native";

import { MIN_TOUCH_TARGET, useTheme } from "../../theme/tokens";
import { AppText } from "./AppText";

export type ButtonVariant = "primary" | "secondary" | "ghost";

export function Button({
  label,
  variant = "primary",
  disabled,
  style,
  ...rest
}: Omit<PressableProps, "children"> & { label: string; variant?: ButtonVariant }) {
  const { colors, radius, spacing } = useTheme();
  const backgroundColor =
    variant === "primary" ? colors.accent : variant === "secondary" ? colors.subtle : "transparent";
  const borderColor = variant === "secondary" ? colors.border : "transparent";
  const textColor =
    variant === "primary" ? colors.onAccent : variant === "ghost" ? colors.accent : colors.foreground;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      {...rest}
      style={(state: PressableStateCallbackType) => [
        styles.base,
        {
          backgroundColor,
          borderColor,
          borderRadius: radius.sm,
          paddingHorizontal: spacing.lg,
          opacity: disabled ? 0.5 : state.pressed ? 0.8 : 1,
        },
        typeof style === "function" ? style(state) : style,
      ]}
    >
      <AppText
        variant="bodyLarge"
        color={textColor}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.9}
        style={styles.label}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH_TARGET,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { fontWeight: "600", flexShrink: 0, textAlign: "center" },
});
