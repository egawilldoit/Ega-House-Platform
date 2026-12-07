import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useTheme } from "../../theme/tokens";
import { AppText } from "./AppText";

export function EmptyState({
  title,
  description,
  icon,
  action,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  const { colors, spacing } = useTheme();

  return (
    <View style={[styles.container, { gap: spacing.sm }]}>
      {icon}
      <AppText variant="title">{title}</AppText>
      {description ? (
        <AppText variant="body" color={colors.muted} style={styles.description}>
          {description}
        </AppText>
      ) : null}
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 48,
  },
  description: { textAlign: "center", maxWidth: 320 },
});
