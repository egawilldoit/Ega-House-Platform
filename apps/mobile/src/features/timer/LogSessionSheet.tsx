import type { MobileTaskListItem } from "@ega/contracts/mobile";
import { Check, ChevronDown, X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  AppText,
  Button,
  IconButton,
  Input,
  Press,
  SegmentedControl,
  SheetHandle,
  type SegmentedOption,
} from "../../components/ui";
import { useOnlineStatus } from "../../lib/useOnline";
import { useTheme } from "../../theme/tokens";
import {
  buildLogSessionTiming,
  formatDurationMinutes,
  getDefaultLogTimes,
  pickDefaultTaskId,
  shiftLogTime,
  validateLogSessionForm,
  type LogDayChoice,
} from "../tracking/logSession";
import { getDeviceTimezone } from "../tracking/settings";
import { useLogSession } from "./useLogSession";

const DAY_OPTIONS = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
] as const satisfies readonly SegmentedOption<LogDayChoice>[];

export type LogSessionPrefill = {
  day?: LogDayChoice;
  startTime?: string;
  endTime?: string;
  taskId?: string | null;
};

function TaskPickerModal({
  visible,
  tasks,
  selectedId,
  onSelect,
  onClose,
}: {
  visible: boolean;
  tasks: readonly MobileTaskListItem[];
  selectedId: string | null;
  onSelect: (taskId: string) => void;
  onClose: () => void;
}) {
  const { colors, spacing, radius } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.overlay, { backgroundColor: colors.overlay }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss task picker"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderTopLeftRadius: radius.lg,
              borderTopRightRadius: radius.lg,
            },
          ]}
        >
          <SheetHandle />
          <View
            style={[styles.header, { borderBottomColor: colors.border, padding: spacing.lg }]}
          >
            <AppText variant="title">Task</AppText>
            <IconButton accessibilityLabel="Close task picker" onPress={onClose}>
              <X color={colors.muted} size={22} />
            </IconButton>
          </View>
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: spacing.lg,
              paddingBottom: insets.bottom + spacing.xl,
            }}
            keyboardShouldPersistTaps="handled"
          >
            {tasks.map((task) => {
              const selected = task.id === selectedId;
              return (
                <Press
                  key={task.id}
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel={task.title}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    onSelect(task.id);
                    onClose();
                  }}
                  style={[styles.pickerItem, { gap: spacing.sm, borderBottomColor: colors.border }]}
                >
                  <View style={styles.pickerCopy}>
                    <AppText
                      variant="bodyLarge"
                      color={selected ? colors.foreground : colors.muted}
                      numberOfLines={1}
                    >
                      {task.title}
                    </AppText>
                    {task.project?.name ? (
                      <AppText variant="meta" color={colors.muted} numberOfLines={1}>
                        {task.project.name}
                      </AppText>
                    ) : null}
                  </View>
                  {selected ? <Check color={colors.accent} size={20} /> : null}
                </Press>
              );
            })}
            {tasks.length === 0 ? (
              <AppText variant="meta" color={colors.muted} style={{ paddingVertical: spacing.lg }}>
                No active tasks available.
              </AppText>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function TimeField({
  label,
  value,
  onChangeText,
  onShift,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  onShift: (deltaMinutes: number) => void;
}) {
  const { spacing } = useTheme();

  return (
    <View style={{ gap: spacing.sm }}>
      <Input
        label={label}
        value={value}
        onChangeText={onChangeText}
        placeholder="HH:MM"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={5}
        keyboardType="numbers-and-punctuation"
      />
      <View style={{ flexDirection: "row", gap: spacing.sm }}>
        <Button
          label="- 15 min"
          variant="secondary"
          accessibilityLabel={`${label} 15 minutes earlier`}
          onPress={() => onShift(-15)}
          style={styles.shiftButton}
        />
        <Button
          label="+ 15 min"
          variant="secondary"
          accessibilityLabel={`${label} 15 minutes later`}
          onPress={() => onShift(15)}
          style={styles.shiftButton}
        />
      </View>
    </View>
  );
}

export function LogSessionSheet({
  visible,
  tasks,
  defaultTaskId,
  prefill,
  onClose,
}: {
  visible: boolean;
  tasks: readonly MobileTaskListItem[];
  defaultTaskId?: string | null;
  prefill?: LogSessionPrefill | null;
  onClose: () => void;
}) {
  const { colors, spacing, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const online = useOnlineStatus();
  const logSession = useLogSession();
  const resetMutation = logSession.reset;
  const [taskId, setTaskId] = useState<string | null>(null);
  const [day, setDay] = useState<LogDayChoice>("today");
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("10:00");
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    if (!visible) return;
    resetMutation();
    const defaults = getDefaultLogTimes(new Date(), getDeviceTimezone());
    setDay(prefill?.day ?? defaults.day);
    setStartTime(prefill?.startTime ?? defaults.startTime);
    setEndTime(prefill?.endTime ?? defaults.endTime);
    setTaskId(null);
    setPickerOpen(false);
  }, [visible, prefill, resetMutation]);

  useEffect(() => {
    if (!visible || taskId !== null) return;
    const recent = prefill?.taskId ?? defaultTaskId ?? null;
    const fallback = pickDefaultTaskId(
      tasks.map((task) => task.id),
      recent,
    );
    if (fallback) setTaskId(fallback);
  }, [visible, taskId, tasks, prefill?.taskId, defaultTaskId]);

  const timezone = getDeviceTimezone();
  const now = new Date();
  const timing = buildLogSessionTiming({ day, startTime, endTime, now, timezone });
  const validation = validateLogSessionForm({ taskId, day, startTime, endTime, now, timezone });
  const durationLabel = timing.ok ? formatDurationMinutes(timing.durationMinutes) : "—";
  const selectedTask = tasks.find((task) => task.id === taskId) ?? null;
  const saving = logSession.isPending;
  const canSave = validation.ok && online && !saving;

  function edit(run: () => void): void {
    if (logSession.error) logSession.reset();
    run();
  }

  function save(): void {
    if (!validation.ok) return;
    logSession.mutate(
      {
        taskId: validation.taskId,
        startedAt: validation.startedAt,
        endedAt: validation.endedAt,
      },
      { onSuccess: onClose },
    );
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={[styles.overlay, { backgroundColor: colors.overlay }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss log session form"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderTopLeftRadius: radius.lg,
              borderTopRightRadius: radius.lg,
            },
          ]}
        >
          <SheetHandle />
          <View style={[styles.header, { borderBottomColor: colors.border, padding: spacing.lg }]}>
            <AppText variant="title">Log past session</AppText>
            <IconButton accessibilityLabel="Close log session form" onPress={onClose}>
              <X color={colors.muted} size={22} />
            </IconButton>
          </View>

          <ScrollView
            contentContainerStyle={{
              padding: spacing.lg,
              gap: spacing.lg,
              paddingBottom: insets.bottom + spacing.xxl,
            }}
            keyboardShouldPersistTaps="handled"
          >
            <View style={{ gap: spacing.sm }}>
              <AppText variant="label" color={colors.muted}>
                Task
              </AppText>
              <Press
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel="Choose task"
                disabled={tasks.length === 0}
                onPress={() => setPickerOpen(true)}
                style={[
                  styles.pickerRow,
                  {
                    borderColor: colors.border,
                    borderRadius: radius.md,
                    backgroundColor: colors.subtle,
                    paddingHorizontal: spacing.md,
                  },
                ]}
              >
                <AppText variant="bodyLarge" numberOfLines={1} style={styles.pickerName}>
                  {selectedTask?.title ??
                    (tasks.length === 0 ? "No active tasks" : "Choose a task")}
                </AppText>
                <ChevronDown color={colors.muted} size={18} />
              </Press>
            </View>

            <View style={{ gap: spacing.sm }}>
              <AppText variant="label" color={colors.muted}>
                Day
              </AppText>
              <SegmentedControl
                options={DAY_OPTIONS}
                value={day}
                onChange={(value) => edit(() => setDay(value))}
              />
            </View>

            <TimeField
              label="Start"
              value={startTime}
              onChangeText={(value) => edit(() => setStartTime(value))}
              onShift={(delta) => edit(() => setStartTime((current) => shiftLogTime(current, delta)))}
            />
            <TimeField
              label="End"
              value={endTime}
              onChangeText={(value) => edit(() => setEndTime(value))}
              onShift={(delta) => edit(() => setEndTime((current) => shiftLogTime(current, delta)))}
            />

            <AppText variant="meta" color={timing.ok ? colors.accent : colors.muted}>
              Duration · {durationLabel}
            </AppText>

            {!validation.ok ? (
              <AppText variant="meta" color={colors.danger}>
                {validation.error}
              </AppText>
            ) : null}

            {logSession.error ? (
              <AppText variant="meta" color={colors.danger}>
                {logSession.error instanceof Error
                  ? logSession.error.message
                  : "Could not save session."}
              </AppText>
            ) : null}

            <Button
              label={saving ? "Saving…" : "Save session"}
              disabled={!canSave}
              onPress={save}
              style={{ minHeight: 52 }}
            />

            {!online ? (
              <AppText variant="meta" color={colors.muted}>
                Connect to log a past session.
              </AppText>
            ) : null}
          </ScrollView>
        </View>

        <TaskPickerModal
          visible={pickerOpen}
          tasks={tasks}
          selectedId={taskId}
          onSelect={(nextTaskId) => edit(() => setTaskId(nextTaskId))}
          onClose={() => setPickerOpen(false)}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: "flex-end" },
  sheet: { maxHeight: "92%", borderTopWidth: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
  },
  pickerName: { flex: 1 },
  pickerItem: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerCopy: { flex: 1, gap: 2 },
  shiftButton: { flex: 1, paddingHorizontal: 8 },
});
