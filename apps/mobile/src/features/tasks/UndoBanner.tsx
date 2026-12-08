import type { MobileTaskListItem } from "@ega/contracts/mobile";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";

import { AppText, Button } from "../../components/ui";
import { useTheme } from "../../theme/tokens";

const UNDO_WINDOW_MS = 6_000;

export function UndoBanner({
  task,
  onUndo,
  onDismiss,
  bottomOffset = 16,
}: {
  task: MobileTaskListItem;
  onUndo: () => void;
  onDismiss: () => void;
  bottomOffset?: number;
}) {
  const { colors, spacing, radius } = useTheme();

  useEffect(() => {
    const timeout = setTimeout(onDismiss, UNDO_WINDOW_MS);
    return () => clearTimeout(timeout);
  }, [task.id, onDismiss]);

  return (
    <View
      style={[
        styles.banner,
        {
          bottom: bottomOffset,
          backgroundColor: colors.elevated,
          borderColor: colors.border,
          borderRadius: radius.md,
          padding: spacing.md,
          gap: spacing.sm,
        },
      ]}
    >
      <AppText variant="body" numberOfLines={1} style={styles.copy}>
        Archived “{task.title}”
      </AppText>
      <Button label="Undo" variant="ghost" onPress={onUndo} style={styles.action} />
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
  },
  copy: { flex: 1 },
  action: { minHeight: 48, paddingHorizontal: 12 },
});
