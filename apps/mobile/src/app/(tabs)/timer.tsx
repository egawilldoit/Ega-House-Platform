import { Play, RefreshCw, Square } from "lucide-react-native";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";

import { AppText, Button, Chip, EmptyState, IconButton, ListRow, Screen } from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import { useTasks } from "../../features/tasks/queries";
import { ElapsedClock } from "../../features/timer/ElapsedClock";
import { useTimerActions } from "../../features/timer/useTimerActions";
import { useTimerWorkspace } from "../../features/timer/useTimer";

export default function TimerScreen() {
  const { colors, spacing, radius } = useTheme();
  const workspaceQuery = useTimerWorkspace();
  const tasksQuery = useTasks("active");
  const timer = useTimerActions();

  const activeSession = workspaceQuery.data?.activeSession ?? null;
  const tasks = tasksQuery.data?.tasks ?? [];
  const activeTaskVisible =
    activeSession !== null && tasks.some((task) => task.id === activeSession.taskId);
  const busy = timer.start.isPending || timer.switchTask.isPending;

  return (
    <Screen padded={false}>
      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={workspaceQuery.isRefetching}
            onRefresh={() => void workspaceQuery.refetch()}
            tintColor={colors.accent}
          />
        }
      >
        <View style={styles.titleRow}>
          <AppText variant="page">Timer</AppText>
          <Chip label="Synced" tone="success" />
        </View>

        {workspaceQuery.error ? (
          <AppText variant="meta" color={colors.danger}>
            {workspaceQuery.error.message}
          </AppText>
        ) : null}

        {activeSession ? (
          <View
            style={[
              styles.sessionCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderRadius: radius.lg,
                padding: spacing.lg,
                gap: spacing.sm,
              },
            ]}
          >
            <AppText variant="label" color={colors.muted}>
              Active focus
            </AppText>
            <AppText variant="title" numberOfLines={2}>
              {activeSession.taskTitle}
            </AppText>
            <ElapsedClock startedAt={activeSession.startedAt} />
            {!activeTaskVisible ? (
              <AppText variant="meta" color={colors.warning}>
                This session started on another device.
              </AppText>
            ) : null}
            {timer.stop.error ? (
              <AppText variant="meta" color={colors.danger}>
                {timer.stop.error.message}
              </AppText>
            ) : null}
            <Button
              label={timer.stop.isPending ? "Stopping…" : "Stop timer"}
              variant="secondary"
              disabled={timer.stop.isPending}
              onPress={() => timer.stop.mutate(activeSession.sessionId)}
            />
          </View>
        ) : (
          <EmptyState
            title={workspaceQuery.isLoading ? "Loading timer…" : "No timer running"}
            description="Choose a task below to start a focus session."
            icon={<Square color={colors.muted} size={28} />}
          />
        )}

        <View style={{ gap: spacing.sm }}>
          <AppText variant="label" color={colors.muted}>
            {activeSession ? "Switch task" : "Start a task"}
          </AppText>
          {tasks.map((task) => {
            const running = activeSession?.taskId === task.id;
            return (
              <ListRow
                key={task.id}
                title={task.title}
                subtitle={`${task.priority}${task.dueDate ? ` · due ${task.dueDate}` : ""}`}
                trailing={
                  <IconButton
                    accessibilityLabel={running ? `${task.title} is running` : `Start ${task.title}`}
                    disabled={busy || running}
                    onPress={() =>
                      activeSession ? timer.switchTask.mutate(task.id) : timer.start.mutate(task.id)
                    }
                  >
                    {running ? (
                      <RefreshCw color={colors.success} size={20} />
                    ) : (
                      <Play color={colors.accent} size={20} />
                    )}
                  </IconButton>
                }
              />
            );
          })}
          {!tasksQuery.isLoading && tasks.length === 0 ? (
            <AppText variant="meta" color={colors.muted}>
              No active tasks available.
            </AppText>
          ) : null}
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sessionCard: { borderWidth: 1 },
});
