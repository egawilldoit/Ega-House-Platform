import { StyleSheet, View } from "react-native";

import { MIN_TOUCH_TARGET, useTheme } from "../../theme/tokens";
import { AppText } from "./AppText";
import { Press } from "./Press";

export function Chip({
  label,
  tone = "neutral",
  selected,
  onPress,
  dotColor,
}: {
  label: string;
  tone?: "neutral" | "accent" | "success" | "warning" | "danger" | "urgent";
  selected?: boolean;
  onPress?: () => void;
  /** Optional priority dot rendered before the label. */
  dotColor?: string;
}) {
  const { colors, radius, spacing } = useTheme();
  const palette = {
    neutral: { background: colors.subtle, foreground: colors.muted },
    accent: { background: colors.accentSoft, foreground: colors.accent },
    success: { background: colors.successSoft, foreground: colors.success },
    warning: { background: colors.warningSoft, foreground: colors.warning },
    danger: { background: colors.dangerSoft, foreground: colors.danger },
    urgent: { background: colors.dangerSoft, foreground: colors.urgent },
  }[tone];
  const background = selected ? colors.foreground : palette.background;
  const foreground = selected ? colors.onForeground : palette.foreground;
  const content = (
    <>
      {dotColor ? (
        <View
          style={[
            styles.dot,
            { backgroundColor: selected ? colors.onForeground : dotColor },
          ]}
        />
      ) : null}
      <AppText variant="meta" color={foreground}>
        {label}
      </AppText>
    </>
  );
  const style = [
    styles.chip,
    {
      backgroundColor: background,
      borderRadius: radius.pill,
      paddingHorizontal: spacing.md,
      borderColor: selected ? colors.foreground : colors.border,
      minHeight: onPress ? MIN_TOUCH_TARGET : 28,
    },
  ];

  if (!onPress) return <View style={style}>{content}</View>;

  return (
    <Press
      haptic="selection"
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      style={style}
    >
      {content}
    </Press>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
