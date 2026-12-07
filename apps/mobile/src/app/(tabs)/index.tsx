import type { MobileTaskListItem } from "@ega/contracts/mobile";
import { useCallback, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";

import { AppText, Button, Chip, EmptyState, Screen } from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import { useTimerActions } from "../../features/timer/useTimerActions";
import { TaskFormSheet } from "../../features/tasks/TaskFormSheet";
import { TaskRow } from "../../features/tasks/TaskRow";
import { UndoBanner } from "../../features/tasks/UndoBanner";
import { useUnarchiveTask, useUpdateTask } from "../../features/tasks/mutations";
import { useTasks, type TaskFilter } from "../../features/tasks/queries";

const FILTERS: TaskFilter[] = ["active", "completed", "all"];

export default function TasksScreen() {
  const { colors, spacing } = useTheme();
  const [filter, setFilter] = useState<TaskFilter>("active");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<MobileTaskListItem | null>(null);
  const [archived, setArchived] = useState<MobileTaskListItem | null>(null);

  const tasksQuery = useTasks(filter);
  const { mutate: updateTask } = useUpdateTask();
  const { mutate: unarchiveTask } = useUnarchiveTask();
  const timer = useTimerActions();

  const openCreate = useCallback(() => {
    setEditing(null);
    setSheetOpen(true);
  }, []);

  const openEdit = useCallback((task: MobileTaskListItem) => {
    setEditing(task);
    setSheetOpen(true);
  }, []);

  const toggleComplete = useCallback(
    (task: MobileTaskListItem) => {
      updateTask({
        taskId: task.id,
        input: { status: task.status === "done" ? "todo" : "done" },
      });
    },
    [updateTask],
  );

  const startTimer = useCallback(
    (task: MobileTaskListItem) => {
      // Switching handles both cases: no active session starts, an active one
      // switches instead of failing with a 409.
      timer.switchTask.mutate(task.id);
    },
    [timer.switchTask],
  );

  const tasks = tasksQuery.data?.tasks ?? [];

  return (
    <Screen padded={false}>
      <FlatList
        data={tasks}
        keyExtractor={(task) => task.id}
        renderItem={({ item }) => (
          <TaskRow
            task={item}
            onPress={openEdit}
            onToggleComplete={toggleComplete}
            onStartTimer={startTimer}
          />
        )}
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: 120, gap: spacing.sm }}
        refreshControl={
          <RefreshControl
            refreshing={tasksQuery.isRefetching}
            onRefresh={() => void tasksQuery.refetch()}
            tintColor={colors.accent}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: spacing.md, marginBottom: spacing.sm }}>
            <View style={styles.titleRow}>
              <AppText variant="page">Tasks</AppText>
              <Chip label={`${tasks.length}`} tone="accent" />
            </View>
            <View style={styles.wrap}>
              {FILTERS.map((value) => (
                <Chip
                  key={value}
                  label={value}
                  selected={filter === value}
                  onPress={() => setFilter(value)}
                />
              ))}
            </View>
            <Button label="Add task" onPress={openCreate} />
            {tasksQuery.error ? (
              <AppText variant="meta" color={colors.danger}>
                {tasksQuery.error.message}
              </AppText>
            ) : null}
            {timer.switchTask.error ? (
              <AppText variant="meta" color={colors.danger}>
                {timer.switchTask.error.message}
              </AppText>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          tasksQuery.isLoading ? (
            <EmptyState title="Loading tasks…" />
          ) : (
            <EmptyState
              title={filter === "active" ? "No active tasks" : "Nothing here yet"}
              description="Pull to refresh, or add a task to get started."
            />
          )
        }
      />

      {archived ? (
        <UndoBanner
          task={archived}
          onUndo={() => unarchiveTask(archived.id, { onSuccess: () => setArchived(null) })}
          onDismiss={() => setArchived(null)}
        />
      ) : null}

      <TaskFormSheet
        visible={sheetOpen}
        task={editing}
        projects={tasksQuery.data?.projects ?? []}
        onArchived={setArchived}
        onClose={() => setSheetOpen(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
