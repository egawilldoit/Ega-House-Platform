import { StyleSheet, Text, type TextProps } from "react-native";

import { useAppTheme } from "../../theme/ThemeProvider";
import type { TypographyVariant } from "../../theme/tokens";

export type AppTextVariant = TypographyVariant | "label";

export function AppText({
  variant = "body",
  color,
  style,
  ...rest
}: TextProps & { variant?: AppTextVariant; color?: string }) {
  const { colors, typography } = useAppTheme();

  return (
    <Text
      {...rest}
      style={[
        { color: color ?? colors.foreground },
        typography[variant === "label" ? "meta" : variant],
        variant === "label" && styles.label,
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  label: {
    fontWeight: "600",
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
});
