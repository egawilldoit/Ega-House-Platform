import type { MobileTaskListItem } from "@ega/contracts/mobile";
import { Circle, CircleCheck, Play } from "lucide-react-native";
import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText, Chip, IconButton } from "../../components/ui";
import { useTheme } from "../../theme/tokens";

type TaskRowProps = {
  task: MobileTaskListItem;
  onPress: (task: MobileTaskListItem) => void;
  onToggleComplete: (task: MobileTaskListItem) => void;
  onStartTimer: (task: MobileTaskListItem) => void;
};

function priorityTone(priority: MobileTaskListItem["priority"]) {
  if (priority === "high" || priority === "urgent") return "danger" as const;
  if (priority === "medium") return "warning" as const;
  return "neutral" as const;
}

export const TaskRow = memo(function TaskRow({
  task,
  onPress,
  onToggleComplete,
  onStartTimer,
}: TaskRowProps) {
  const { colors, spacing } = useTheme();
  const completed = task.status === "done";

  return (
    <View style={[styles.row, { borderBottomColor: colors.border, gap: spacing.sm }]}>
      <IconButton
        accessibilityLabel={completed ? `Reopen ${task.title}` : `Complete ${task.title}`}
        onPress={() => onToggleComplete(task)}
      >
        {completed ? (
          <CircleCheck color={colors.success} size={24} />
        ) : (
          <Circle color={colors.muted} size={24} />
        )}
      </IconButton>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Edit ${task.title}`}
        style={styles.copy}
        onPress={() => onPress(task)}
      >
        <AppText
          variant="bodyLarge"
          color={completed ? colors.muted : colors.foreground}
          style={completed ? styles.completed : undefined}
        >
          {task.title}
        </AppText>
        <View style={[styles.meta, { gap: spacing.xs }]}>
          <Chip label={task.priority} tone={priorityTone(task.priority)} />
          {task.dueDate ? <Chip label={task.dueDate} /> : null}
          {task.project?.name ? <Chip label={task.project.name} /> : null}
        </View>
      </Pressable>

      <IconButton accessibilityLabel={`Start timer for ${task.title}`} onPress={() => onStartTimer(task)}>
        <Play color={colors.accent} size={22} />
      </IconButton>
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
  copy: { flex: 1, gap: 4 },
  meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" },
  completed: { textDecorationLine: "line-through" },
});
