import { useRouter } from "expo-router";
import { Square } from "lucide-react-native";
import { StyleSheet, View } from "react-native";

import { AppText, IconButton, LiveDot, Press } from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import { ElapsedClock } from "./ElapsedClock";
import { useTimerActions } from "./useTimerActions";
import { useTimerWorkspace } from "./useTimer";

/** Sticky focus bar shown above the tab bar on every non-Timer tab. */
export function MiniTimerBar() {
  const { colors, spacing, radius } = useTheme();
  const router = useRouter();
  const workspaceQuery = useTimerWorkspace();
  const timer = useTimerActions();
  const activeSession = workspaceQuery.data?.activeSession ?? null;

  if (!activeSession) return null;

  return (
    <View
      style={[
        styles.bar,
        {
          marginHorizontal: spacing.md,
          marginBottom: spacing.sm,
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderRadius: radius.md,
          paddingHorizontal: spacing.md,
        },
      ]}
    >
      <Press
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel="Open timer"
        onPress={() => router.push("/(tabs)/timer")}
        style={[styles.open, { gap: spacing.sm }]}
      >
        <LiveDot />
        <AppText variant="bodyLarge" numberOfLines={1} style={styles.title}>
          {activeSession.taskTitle}
        </AppText>
        <ElapsedClock startedAt={activeSession.startedAt} variant="compact" />
      </Press>
      <IconButton
        tone="danger"
        size={44}
        haptic="medium"
        accessibilityLabel="Stop timer"
        disabled={timer.stop.isPending}
        onPress={() => timer.stop.mutate(activeSession.sessionId)}
      >
        <Square color={colors.danger} size={18} fill={colors.danger} />
      </IconButton>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
  },
  open: { flex: 1, flexDirection: "row", alignItems: "center", minHeight: 48 },
  title: { flex: 1 },
});
