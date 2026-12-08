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
  const { colors, spacing, radius } = useTheme();

  return (
    <View style={[styles.container, { gap: spacing.sm }]}>
      {icon ? (
        <View
          style={[
            styles.icon,
            {
              backgroundColor: colors.subtle,
              borderColor: colors.border,
              borderRadius: radius.pill,
            },
          ]}
        >
          {icon}
        </View>
      ) : null}
      <AppText variant="title" style={styles.copy}>
        {title}
      </AppText>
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
    paddingHorizontal: 24,
  },
  icon: {
    width: 56,
    height: 56,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    marginBottom: 4,
  },
  copy: { textAlign: "center", maxWidth: 260 },
  description: { textAlign: "center", maxWidth: 260 },
});
