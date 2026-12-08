import type { MobileTaskListItem } from "@ega/contracts/mobile";
import { Plus } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import { RefreshControl, SectionList, StyleSheet, View } from "react-native";

import { AppText, EmptyState, Press, Screen, SegmentedControl } from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import { TaskFormSheet } from "../../features/tasks/TaskFormSheet";
import { TaskRow } from "../../features/tasks/TaskRow";
import { UndoBanner } from "../../features/tasks/UndoBanner";
import { getLocalTodayIso, groupActiveTasks, type TaskSection } from "../../features/tasks/grouping";
import { useUnarchiveTask, useUpdateTask } from "../../features/tasks/mutations";
import { useTasks, type TaskFilter } from "../../features/tasks/queries";
import { useTimerWorkspace } from "../../features/timer/useTimer";
import { useTimerActions } from "../../features/timer/useTimerActions";

const FILTERS = [
  { value: "active", label: "Active" },
  { value: "completed", label: "Completed" },
  { value: "all", label: "All" },
] as const satisfies readonly { value: TaskFilter; label: string }[];

export default function TasksScreen() {
  const { colors, spacing, radius } = useTheme();
  const [filter, setFilter] = useState<TaskFilter>("active");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<MobileTaskListItem | null>(null);
  const [archived, setArchived] = useState<MobileTaskListItem | null>(null);

  const tasksQuery = useTasks(filter);
  const workspaceQuery = useTimerWorkspace();
  const { mutate: updateTask } = useUpdateTask();
  const { mutate: unarchiveTask } = useUnarchiveTask();
  const timer = useTimerActions();

  const activeSession = workspaceQuery.data?.activeSession ?? null;
  const loadedTasks = tasksQuery.data?.tasks;
  const tasks = useMemo(() => loadedTasks ?? [], [loadedTasks]);
  const todayIso = getLocalTodayIso();

  const sections: (Omit<TaskSection, "key"> & { key: string })[] = useMemo(
    () =>
      filter === "active"
        ? groupActiveTasks(tasks, todayIso)
        : [{ key: "all", title: "", tone: "muted", data: tasks }],
    [filter, tasks, todayIso],
  );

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

  return (
    <Screen padded={false}>
      <SectionList
        sections={sections}
        keyExtractor={(task) => task.id}
        stickySectionHeadersEnabled={false}
        renderItem={({ item }) => (
          <TaskRow
            task={item}
            onPress={openEdit}
            onToggleComplete={toggleComplete}
            onStartTimer={startTimer}
            isActiveTimer={item.id === activeSession?.taskId}
          />
        )}
        renderSectionHeader={({ section }) =>
          section.title ? (
            <View style={{ paddingTop: spacing.md, paddingBottom: spacing.xs }}>
              <AppText
                variant="section"
                color={
                  section.tone === "urgent"
                    ? colors.urgent
                    : section.tone === "accent"
                      ? colors.accent
                      : colors.muted
                }
              >
                {`${section.title} · ${section.data.length}`}
              </AppText>
            </View>
          ) : null
        }
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={tasksQuery.isRefetching}
            onRefresh={() => void tasksQuery.refetch()}
            tintColor={colors.accent}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: spacing.md, marginBottom: spacing.sm }}>
            <View style={[styles.titleRow, { paddingRight: spacing.sm }]}>
              <AppText variant="page">Tasks</AppText>
              <AppText variant="meta" color={colors.muted}>
                {tasks.length}
              </AppText>
            </View>
            <SegmentedControl options={FILTERS} value={filter} onChange={setFilter} />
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
          bottomOffset={activeSession ? 76 : 16}
          onUndo={() => unarchiveTask(archived.id, { onSuccess: () => setArchived(null) })}
          onDismiss={() => setArchived(null)}
        />
      ) : null}

      {archived ? null : (
        <Press
          haptic="light"
          accessibilityRole="button"
          accessibilityLabel="Add task"
          onPress={openCreate}
          style={[
            styles.fab,
            {
              backgroundColor: colors.accent,
              borderRadius: radius.pill,
              bottom: activeSession ? 84 : 20,
            },
          ]}
        >
          <Plus color={colors.onAccent} size={26} />
        </Press>
      )}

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
  fab: {
    position: "absolute",
    right: 20,
    width: 56,
    height: 56,
    alignItems: "center",
    justifyContent: "center",
  },
});
