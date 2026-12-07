import { StyleSheet, View } from "react-native";

import { useTheme } from "../../theme/tokens";
import { AppText } from "./AppText";

export function Chip({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "neutral" | "accent" | "success" | "warning" | "danger";
}) {
  const { colors, radius, spacing } = useTheme();
  const palette = {
    neutral: { background: colors.subtle, foreground: colors.muted },
    accent: { background: colors.accentSoft, foreground: colors.accent },
    success: { background: colors.successSoft, foreground: colors.success },
    warning: { background: colors.warningSoft, foreground: colors.warning },
    danger: { background: colors.dangerSoft, foreground: colors.danger },
  }[tone];

  return (
    <View
      style={[
        styles.chip,
        { backgroundColor: palette.background, borderRadius: radius.pill, paddingHorizontal: spacing.sm },
      ]}
    >
      <AppText variant="meta" color={palette.foreground}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 24,
    alignItems: "center",
    justifyContent: "center",
  },
});
