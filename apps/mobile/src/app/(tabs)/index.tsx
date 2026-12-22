import type { MobileTaskListItem } from "@ega/contracts/mobile";
import { useLocalSearchParams } from "expo-router";
import { Plus } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshControl, SectionList, StyleSheet, View } from "react-native";

import {
  AppText,
  Button,
  EmptyState,
  Press,
  Screen,
  SearchBar,
  SegmentedControl,
  SkeletonRow,
} from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import { OutboxStatusPill } from "../../features/outbox/OutboxStatusPill";
import { QueuedOutboxRow } from "../../features/outbox/QueuedOutboxRow";
import { useOutboxEntries } from "../../features/outbox/useOutbox";
import { TaskFormSheet } from "../../features/tasks/TaskFormSheet";
import { TaskRow } from "../../features/tasks/TaskRow";
import { UndoBanner } from "../../features/tasks/UndoBanner";
import {
  getLocalTodayIso,
  groupActiveTasks,
  isBacklogTask,
  type TaskSection,
} from "../../features/tasks/grouping";
import {
  usePlanTaskForToday,
  useUnarchiveTask,
  useUpdateTask,
} from "../../features/tasks/mutations";
import { DEFAULT_TASK_LIMIT, useTasks, type TaskFilter } from "../../features/tasks/queries";
import { useTimerWorkspace } from "../../features/timer/useTimer";
import { useTimerActions } from "../../features/timer/useTimerActions";
import { usePullRefresh } from "../../lib/usePullRefresh";

const FILTERS = [
  { value: "active", label: "Active" },
  { value: "backlog", label: "Backlog" },
  { value: "completed", label: "Completed" },
  { value: "all", label: "All" },
] as const satisfies readonly { value: TaskFilter; label: string }[];

const SKELETON_ROWS = [0, 1, 2, 3] as const;

function matchesSearch(task: MobileTaskListItem, needle: string): boolean {
  if (!needle) return true;
  return (
    task.title.toLowerCase().includes(needle) ||
    (task.project?.name.toLowerCase().includes(needle) ?? false)
  );
}

export default function TasksScreen() {
  const { colors, spacing, radius } = useTheme();
  const [filter, setFilter] = useState<TaskFilter>("active");
  const [limit, setLimit] = useState(DEFAULT_TASK_LIMIT);
  const [search, setSearch] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<MobileTaskListItem | null>(null);
  const [archived, setArchived] = useState<MobileTaskListItem | null>(null);
  const { compose } = useLocalSearchParams<{ compose?: string }>();
  const lastComposeRef = useRef<string | null>(null);

  // Widget "+ Task" deep link: open the creator once per compose nonce.
  useEffect(() => {
    if (!compose || compose === lastComposeRef.current) return;
    lastComposeRef.current = compose;
    setEditing(null);
    setSheetOpen(true);
  }, [compose]);

  const tasksQuery = useTasks(filter, limit);
  const pull = usePullRefresh(tasksQuery.refetch);
  const workspaceQuery = useTimerWorkspace();
  const outboxEntries = useOutboxEntries().filter((entry) => entry.kind === "create-task");
  const { mutate: updateTask } = useUpdateTask();
  const { mutate: unarchiveTask } = useUnarchiveTask();
  const { mutate: planTask, error: planError } = usePlanTaskForToday();
  const timer = useTimerActions();

  const activeSession = workspaceQuery.data?.activeSession ?? null;
  const loadedTasks = tasksQuery.data?.tasks;
  const tasks = useMemo(() => loadedTasks ?? [], [loadedTasks]);
  const todayIso = getLocalTodayIso();
  const needle = search.trim().toLowerCase();
  const visibleTasks = useMemo(
    () => tasks.filter((task) => matchesSearch(task, needle)),
    [tasks, needle],
  );

  const sections: (Omit<TaskSection, "key"> & { key: string })[] = useMemo(() => {
    if (filter === "active") return groupActiveTasks(visibleTasks, todayIso);
    if (filter === "backlog") {
      const backlog = visibleTasks.filter(isBacklogTask);
      return backlog.length
        ? [{ key: "backlog", title: "Backlog", tone: "muted", data: backlog }]
        : [];
    }
    return [{ key: "all", title: "", tone: "muted", data: visibleTasks }];
  }, [filter, visibleTasks, todayIso]);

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

  const moveToToday = useCallback(
    (task: MobileTaskListItem) => planTask({ taskId: task.id, date: todayIso }),
    [planTask, todayIso],
  );

  const changeFilter = useCallback((next: TaskFilter) => {
    setFilter(next);
    setLimit(DEFAULT_TASK_LIMIT);
  }, []);

  const canLoadMore = loadedTasks !== undefined && loadedTasks.length >= limit;

  return (
    <Screen padded={false}>
      <SectionList
        sections={sections}
        keyExtractor={(task) => task.id}
        stickySectionHeadersEnabled={false}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        renderItem={({ item }) => (
          <TaskRow
            task={item}
            todayIso={todayIso}
            onPress={openEdit}
            onToggleComplete={toggleComplete}
            onStartTimer={startTimer}
            onMoveToToday={filter === "backlog" ? moveToToday : undefined}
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
            refreshing={pull.refreshing}
            onRefresh={pull.onRefresh}
            tintColor={colors.accent}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: spacing.md, marginBottom: spacing.sm }}>
            <View style={[styles.titleRow, { paddingRight: spacing.sm }]}>
              <AppText variant="page">Tasks</AppText>
              <AppText variant="meta" color={colors.muted}>
                {visibleTasks.length}
              </AppText>
            </View>
            <SegmentedControl options={FILTERS} value={filter} onChange={changeFilter} />
            <SearchBar
              value={search}
              onChangeText={setSearch}
              placeholder="Search tasks or projects"
            />
            <OutboxStatusPill entries={outboxEntries} />
            {outboxEntries.map((entry) => (
              <QueuedOutboxRow key={entry.id} entry={entry} />
            ))}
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
            {planError ? (
              <AppText variant="meta" color={colors.danger}>
                {planError.message}
              </AppText>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          tasksQuery.isLoading ? (
            <View accessibilityLabel="Loading tasks">
              {SKELETON_ROWS.map((row) => (
                <SkeletonRow key={row} />
              ))}
            </View>
          ) : (
            <EmptyState
              title={
                needle
                  ? "No matches"
                  : filter === "active"
                    ? "No active tasks"
                    : filter === "backlog"
                      ? "Backlog is clear"
                      : filter === "completed"
                        ? "Nothing completed yet"
                        : "Nothing here yet"
              }
              description={
                needle
                  ? "Try a different word or clear the search."
                  : "Pull to refresh, or add a task to get started."
              }
            />
          )
        }
        ListFooterComponent={
          canLoadMore ? (
            <View style={{ paddingTop: spacing.lg }}>
              <Button
                label="Load more"
                variant="secondary"
                disabled={tasksQuery.isPending}
                onPress={() => setLimit((current) => current + DEFAULT_TASK_LIMIT)}
              />
            </View>
          ) : undefined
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
