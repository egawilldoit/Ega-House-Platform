import { onlineManager } from "@tanstack/react-query";
import { Play, Square } from "lucide-react-native";
import { useSyncExternalStore } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";

import {
  AppText,
  Button,
  Chip,
  EmptyState,
  IconButton,
  LeaderRow,
  ListRow,
  LiveDot,
  Screen,
} from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import { formatShortDate, getLocalTodayIso } from "../../features/tasks/grouping";
import { useTasks } from "../../features/tasks/queries";
import { ElapsedClock } from "../../features/timer/ElapsedClock";
import { useTimerActions } from "../../features/timer/useTimerActions";
import { useTimerWorkspace } from "../../features/timer/useTimer";

function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeToOnline,
    () => onlineManager.isOnline(),
    () => true,
  );
}

function subscribeToOnline(onChange: () => void): () => void {
  return onlineManager.subscribe(onChange);
}

function formatStartedAt(startedAt: string): string {
  const date = new Date(startedAt);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export default function TimerScreen() {
  const { colors, spacing, radius } = useTheme();
  const online = useOnline();
  const workspaceQuery = useTimerWorkspace();
  const tasksQuery = useTasks("active");
  const timer = useTimerActions();

  const activeSession = workspaceQuery.data?.activeSession ?? null;
  const tasks = tasksQuery.data?.tasks ?? [];
  const activeTaskVisible =
    activeSession !== null && tasks.some((task) => task.id === activeSession.taskId);
  const activeProject = activeSession
    ? tasks.find((task) => task.id === activeSession.taskId)?.project?.name
    : undefined;
  const busy = timer.start.isPending || timer.switchTask.isPending;
  const todayIso = getLocalTodayIso();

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
          {!online ? (
            <Chip label="Offline" tone="warning" />
          ) : workspaceQuery.isError ? (
            <Chip label="Not synced" tone="danger" />
          ) : null}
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
                gap: spacing.md,
              },
            ]}
          >
            <View style={[styles.activeLabel, { gap: spacing.sm }]}>
              <LiveDot />
              <AppText variant="section" color={colors.accent}>
                Active focus
              </AppText>
            </View>
            <AppText variant="title" numberOfLines={2}>
              {activeSession.taskTitle}
            </AppText>
            <ElapsedClock startedAt={activeSession.startedAt} />
            <View style={{ gap: spacing.sm }}>
              <LeaderRow label="Started" value={formatStartedAt(activeSession.startedAt)} />
              <LeaderRow label="Project" value={activeProject ?? "No project"} />
            </View>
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
              variant="danger"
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
            const subtitle = [
              task.priority.charAt(0).toUpperCase() + task.priority.slice(1),
              task.dueDate ? formatShortDate(task.dueDate, todayIso) : null,
              task.project?.name,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <ListRow
                key={task.id}
                title={task.title}
                subtitle={subtitle}
                trailing={
                  running ? (
                    <View style={[styles.running, { gap: spacing.xs }]}>
                      <LiveDot />
                      <AppText variant="meta" color={colors.accent}>
                        Active
                      </AppText>
                    </View>
                  ) : (
                    <IconButton
                      accessibilityLabel={`Start ${task.title}`}
                      haptic="light"
                      disabled={busy}
                      onPress={() =>
                        activeSession ? timer.switchTask.mutate(task.id) : timer.start.mutate(task.id)
                      }
                    >
                      <Play color={colors.accent} size={20} />
                    </IconButton>
                  )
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
  activeLabel: { flexDirection: "row", alignItems: "center" },
  running: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8 },
});
