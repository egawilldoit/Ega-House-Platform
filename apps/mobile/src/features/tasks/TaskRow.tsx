import type { MobileTaskListItem } from "@ega/contracts/mobile";
import { Circle, CircleCheck, Play } from "lucide-react-native";
import { memo } from "react";
import { StyleSheet, View } from "react-native";

import { AppText, LiveDot, Press } from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import { formatShortDate, getLocalTodayIso } from "./grouping";

type TaskRowProps = {
  task: MobileTaskListItem;
  onPress: (task: MobileTaskListItem) => void;
  onToggleComplete: (task: MobileTaskListItem) => void;
  onStartTimer: (task: MobileTaskListItem) => void;
  isActiveTimer?: boolean;
};

function priorityDotColor(
  priority: MobileTaskListItem["priority"],
  colors: ReturnType<typeof useTheme>["colors"],
): string {
  if (priority === "urgent") return colors.urgent;
  if (priority === "high") return colors.danger;
  if (priority === "medium") return colors.warning;
  return colors.faint;
}

export const TaskRow = memo(function TaskRow({
  task,
  onPress,
  onToggleComplete,
  onStartTimer,
  isActiveTimer = false,
}: TaskRowProps) {
  const { colors, spacing, radius } = useTheme();
  const completed = task.status === "done";
  const metadata = [
    task.priority.charAt(0).toUpperCase() + task.priority.slice(1),
    task.dueDate ? formatShortDate(task.dueDate, getLocalTodayIso()) : null,
    task.project?.name,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={[styles.row, { borderBottomColor: colors.border }]}>
      <Press
        haptic="light"
        accessibilityRole="button"
        accessibilityLabel={completed ? `Reopen ${task.title}` : `Complete ${task.title}`}
        onPress={() => onToggleComplete(task)}
        style={styles.leading}
      >
        {completed ? (
          <CircleCheck color={colors.success} size={24} />
        ) : (
          <Circle color={colors.muted} size={24} />
        )}
      </Press>

      <Press
        haptic="none"
        accessibilityRole="button"
        accessibilityLabel={`Edit ${task.title}`}
        onPress={() => onPress(task)}
        style={[styles.copy, { gap: spacing.xs }]}
      >
        <AppText
          variant="bodyLarge"
          color={completed ? colors.muted : colors.foreground}
          numberOfLines={2}
          style={completed ? styles.completed : undefined}
        >
          {task.title}
        </AppText>
        <View style={[styles.meta, { gap: spacing.xs }]}>
          <View
            style={[
              styles.dot,
              { backgroundColor: priorityDotColor(task.priority, colors) },
            ]}
          />
          <AppText variant="meta" color={colors.muted} numberOfLines={1} style={styles.metaText}>
            {metadata}
          </AppText>
        </View>
      </Press>

      {isActiveTimer ? (
        <View
          accessibilityLabel={`${task.title} timer is running`}
          style={[styles.timerSlot, { backgroundColor: colors.accentSoft, borderRadius: radius.pill }]}
        >
          <LiveDot />
        </View>
      ) : (
        <Press
          haptic="light"
          accessibilityRole="button"
          accessibilityLabel={`Start timer for ${task.title}`}
          onPress={() => onStartTimer(task)}
          style={styles.trailing}
        >
          <Play color={colors.muted} size={20} />
        </Press>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
  },
  leading: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  copy: { flex: 1, paddingVertical: 4 },
  meta: { flexDirection: "row", alignItems: "center" },
  metaText: { flexShrink: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  trailing: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  timerSlot: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  completed: { textDecorationLine: "line-through" },
});
