import { Pressable, StyleSheet, View } from "react-native";

import { useTheme } from "../../theme/tokens";
import { AppText } from "./AppText";

export function Chip({
  label,
  tone = "neutral",
  selected,
  onPress,
}: {
  label: string;
  tone?: "neutral" | "accent" | "success" | "warning" | "danger";
  selected?: boolean;
  onPress?: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const palette = {
    neutral: { background: colors.subtle, foreground: colors.muted },
    accent: { background: colors.accentSoft, foreground: colors.accent },
    success: { background: colors.successSoft, foreground: colors.success },
    warning: { background: colors.warningSoft, foreground: colors.warning },
    danger: { background: colors.dangerSoft, foreground: colors.danger },
  }[tone];
  const background = selected ? colors.accent : palette.background;
  const foreground = selected ? colors.onAccent : palette.foreground;
  const content = (
    <AppText variant="meta" color={foreground}>
      {label}
    </AppText>
  );
  const style = [
    styles.chip,
    {
      backgroundColor: background,
      borderRadius: radius.pill,
      paddingHorizontal: spacing.sm,
      borderColor: selected ? colors.accent : colors.border,
    },
  ];

  if (!onPress) return <View style={style}>{content}</View>;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      style={({ pressed }) => [...style, { opacity: pressed ? 0.75 : 1 }]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 32,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
});
