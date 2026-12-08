import { StyleSheet, View } from "react-native";

import { useTheme } from "../../theme/tokens";
import { AppText } from "./AppText";

/** Label on the left, dotted leader, tabular value on the right. */
export function LeaderRow({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  const { colors, spacing } = useTheme();

  return (
    <View style={[styles.row, { gap: spacing.sm }]}>
      <AppText variant="meta" color={colors.muted}>
        {label}
      </AppText>
      <View style={[styles.leader, { borderBottomColor: colors.faint }]} />
      <AppText variant="meta" color={accent ? colors.accent : colors.foreground}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "baseline" },
  leader: {
    flex: 1,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderStyle: "dotted",
    marginBottom: 3,
  },
});
