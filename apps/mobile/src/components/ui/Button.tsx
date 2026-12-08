import { StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

import { MIN_TOUCH_TARGET, useTheme } from "../../theme/tokens";
import { AppText } from "./AppText";
import { Press } from "./Press";

export type ButtonVariant = "primary" | "accent" | "secondary" | "danger" | "ghost";

export function Button({
  label,
  variant = "primary",
  disabled,
  style,
  ...rest
}: Omit<PressableProps, "children" | "style"> & {
  label: string;
  variant?: ButtonVariant;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, radius, spacing } = useTheme();
  const palette = {
    primary: { background: colors.foreground, border: colors.foreground, text: colors.onForeground },
    accent: { background: colors.accent, border: colors.accent, text: colors.onAccent },
    secondary: { background: colors.subtle, border: colors.border, text: colors.foreground },
    danger: { background: colors.dangerSoft, border: colors.danger, text: colors.danger },
    ghost: { background: "transparent", border: colors.border, text: colors.foreground },
  }[variant];

  return (
    <Press
      haptic={variant === "danger" ? "medium" : "selection"}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      {...rest}
      style={[
        styles.base,
        {
          backgroundColor: palette.background,
          borderColor: palette.border,
          borderRadius: radius.pill,
          paddingHorizontal: spacing.lg,
        },
        style,
      ]}
    >
      <AppText
        variant="bodyLarge"
        color={palette.text}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.9}
        style={styles.label}
      >
        {label}
      </AppText>
    </Press>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH_TARGET,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
  },
  label: { fontWeight: "600", flexShrink: 0, textAlign: "center" },
});
