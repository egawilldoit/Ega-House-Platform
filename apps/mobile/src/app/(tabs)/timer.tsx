import { useRouter } from "expo-router";
import { Play, Settings, Square } from "lucide-react-native";
import { useState } from "react";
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
import { useOnlineStatus } from "../../lib/useOnline";
import { usePullRefresh } from "../../lib/usePullRefresh";
import { formatShortDate, getLocalTodayIso } from "../../features/tasks/grouping";
import { useTasks } from "../../features/tasks/queries";
import { useTodayTracking } from "../../features/tracking/useTodayTracking";
import type { TodayGapView } from "../../features/tracking/today";
import { ElapsedClock } from "../../features/timer/ElapsedClock";
import {
  LogSessionSheet,
  type LogSessionPrefill,
} from "../../features/timer/LogSessionSheet";
import { TodayTrackingSection } from "../../features/timer/TodayTrackingSection";
import {
  backdatedStartErrorMessage,
  useBackdatedStart,
} from "../../features/timer/useBackdatedStart";
import { useTimerActions } from "../../features/timer/useTimerActions";
import { useTimerWorkspace } from "../../features/timer/useTimer";

const BACKDATE_OPTIONS = [
  { label: "Now", minutes: 0 },
  { label: "15 min ago", minutes: 15 },
  { label: "30 min ago", minutes: 30 },
  { label: "1 h ago", minutes: 60 },
] as const;

function formatStartedAt(startedAt: string): string {
  const date = new Date(startedAt);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export default function TimerScreen() {
  const { colors, spacing, radius } = useTheme();
  const router = useRouter();
  const online = useOnlineStatus();
  const workspaceQuery = useTimerWorkspace();
  const tasksQuery = useTasks("active");
  const timer = useTimerActions();
  const backdatedStart = useBackdatedStart();
  const today = useTodayTracking();
  const pull = usePullRefresh(() =>
    Promise.all([workspaceQuery.refetch(), today.sessionsQuery.refetch()]),
  );
  const [backdateOffset, setBackdateOffset] = useState(0);
  const [logSheetOpen, setLogSheetOpen] = useState(false);
  const [logPrefill, setLogPrefill] = useState<LogSessionPrefill | null>(null);

  const activeSession = workspaceQuery.data?.activeSession ?? null;
  const tasks = tasksQuery.data?.tasks ?? [];
  const activeTaskVisible =
    activeSession !== null && tasks.some((task) => task.id === activeSession.taskId);
  const activeProject = activeSession
    ? tasks.find((task) => task.id === activeSession.taskId)?.project?.name
    : undefined;
  const busy = timer.switchTask.isPending || backdatedStart.isPending;
  const todayIso = getLocalTodayIso();
  const recentSession = today.view.sessions[today.view.sessions.length - 1];
  const recentTaskId = activeSession?.taskId ?? recentSession?.taskId ?? null;

  function selectBackdate(minutes: number): void {
    setBackdateOffset(minutes);
    if (backdatedStart.error) backdatedStart.reset();
  }

  function startTask(taskId: string): void {
    if (activeSession) {
      timer.switchTask.mutate(taskId);
      return;
    }
    const startedAt =
      backdateOffset > 0
        ? new Date(Date.now() - backdateOffset * 60_000).toISOString()
        : undefined;
    backdatedStart.mutate(
      { taskId, ...(startedAt ? { startedAt } : {}) },
      { onSuccess: () => setBackdateOffset(0) },
    );
  }

  function openLogSession(prefill: LogSessionPrefill | null): void {
    setLogPrefill(prefill);
    setLogSheetOpen(true);
  }

  function addGap(gap: TodayGapView): void {
    openLogSession({
      day: "today",
      startTime: gap.startLabel,
      endTime: gap.endLabel,
      taskId: recentTaskId,
    });
  }

  return (
    <Screen padded={false}>
      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={pull.refreshing}
            onRefresh={pull.onRefresh}
            tintColor={colors.accent}
          />
        }
      >
        <View style={styles.titleRow}>
          <AppText variant="page">Timer</AppText>
          <View style={[styles.headerActions, { gap: spacing.sm }]}>
            {!online ? (
              <Chip label="Offline" tone="warning" />
            ) : workspaceQuery.isError ? (
              <Chip label="Not synced" tone="danger" />
            ) : null}
            <IconButton
              accessibilityLabel="Tracking settings"
              onPress={() => router.push("/tracking-settings")}
            >
              <Settings color={colors.muted} size={22} />
            </IconButton>
          </View>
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

        {!activeSession ? (
          <View style={{ gap: spacing.sm }}>
            <AppText variant="label" color={colors.muted}>
              I started earlier
            </AppText>
            <View style={styles.wrap}>
              {BACKDATE_OPTIONS.map((option) => (
                <Chip
                  key={option.label}
                  label={option.label}
                  selected={backdateOffset === option.minutes}
                  onPress={() => selectBackdate(option.minutes)}
                />
              ))}
            </View>
            {backdatedStart.error ? (
              <AppText variant="meta" color={colors.danger}>
                {backdatedStartErrorMessage(backdatedStart.error)}
              </AppText>
            ) : null}
          </View>
        ) : null}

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
                      onPress={() => startTask(task.id)}
                    >
                      <Play color={colors.accent} size={20} />
                    </IconButton>
                  )
                }
              />
            );
          })}
          {timer.switchTask.error ? (
            <AppText variant="meta" color={colors.danger}>
              {timer.switchTask.error.message}
            </AppText>
          ) : null}
          {!tasksQuery.isLoading && tasks.length === 0 ? (
            <AppText variant="meta" color={colors.muted}>
              No active tasks available.
            </AppText>
          ) : null}
        </View>

        <TodayTrackingSection
          view={today.view}
          summaryLabel={workspaceQuery.data?.summary.trackedTodayLabel ?? null}
          loading={today.sessionsQuery.isLoading}
          errorMessage={today.sessionsQuery.error?.message ?? null}
          online={online}
          onLogSession={() => openLogSession(null)}
          onAddGap={addGap}
        />
      </ScrollView>

      <LogSessionSheet
        visible={logSheetOpen}
        tasks={tasks}
        defaultTaskId={recentTaskId}
        prefill={logPrefill}
        onClose={() => setLogSheetOpen(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerActions: { flexDirection: "row", alignItems: "center" },
  sessionCard: { borderWidth: 1 },
  activeLabel: { flexDirection: "row", alignItems: "center" },
  running: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
