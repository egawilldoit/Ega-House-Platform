import type { MobileTaskListItem, MobileTaskProject } from "@ega/contracts/mobile";
import type { TaskPriority } from "@ega/domain";
import { ChevronDown, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  AppText,
  Button,
  Chip,
  IconButton,
  Input,
  Press,
  SheetHandle,
} from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import { classifyOutboxFailure, enqueueOutboxEntry } from "../../lib/outbox";
import { useOnlineStatus } from "../../lib/useOnline";
import {
  addDaysIso,
  getLocalTodayIso,
  getNextMondayIso,
} from "./grouping";
import {
  useArchiveTask,
  useCancelTaskReminder,
  useCreateTask,
  useCreateTaskReminder,
  useUpdateTask,
} from "./mutations";
import { ProjectPickerModal, getLastProjectId, saveLastProjectId } from "./ProjectPickerModal";
import { computeQuickReminderIso } from "./reminders";

const PRIORITIES: TaskPriority[] = ["low", "medium", "high", "urgent"];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
  );
}

export function TaskFormSheet({
  visible,
  task,
  projects,
  onArchived,
  onClose,
}: {
  visible: boolean;
  task: MobileTaskListItem | null;
  projects: MobileTaskProject[];
  onArchived?: (task: MobileTaskListItem) => void;
  onClose: () => void;
}) {
  const { colors, spacing, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const online = useOnlineStatus();
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [completed, setCompleted] = useState(false);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const projectTouched = useRef(false);
  const [remindAt, setRemindAt] = useState("");
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [queueing, setQueueing] = useState(false);

  const createTask = useCreateTask();
  const updateTask = useUpdateTask();
  const archiveTask = useArchiveTask();
  const createReminder = useCreateTaskReminder();
  const cancelReminder = useCancelTaskReminder();
  const resetCreateTask = createTask.reset;
  const resetUpdateTask = updateTask.reset;
  const resetArchiveTask = archiveTask.reset;
  const resetCreateReminder = createReminder.reset;
  const resetCancelReminder = cancelReminder.reset;

  useEffect(() => {
    if (!visible) return;
    resetCreateTask();
    resetUpdateTask();
    resetArchiveTask();
    resetCreateReminder();
    resetCancelReminder();
    setTitle(task?.title ?? "");
    setPriority(task?.priority ?? "medium");
    setDueDate(task?.dueDate ?? "");
    setCompleted(task?.status === "done");
    setProjectId(task?.project.id ?? projects[0]?.id ?? null);
    setProjectPickerOpen(false);
    projectTouched.current = false;
    setRemindAt("");
    setReminderError(null);
    setQueueing(false);

    if (task) return;
    let cancelled = false;
    void getLastProjectId().then((lastProjectId) => {
      if (cancelled || !lastProjectId || projectTouched.current) return;
      if (projects.some((project) => project.id === lastProjectId)) setProjectId(lastProjectId);
    });
    return () => {
      cancelled = true;
    };
  }, [
    task,
    visible,
    projects,
    resetCreateTask,
    resetUpdateTask,
    resetArchiveTask,
    resetCreateReminder,
    resetCancelReminder,
  ]);

  const todayIso = getLocalTodayIso();
  const trimmedDueDate = dueDate.trim();
  const dueDateValid = trimmedDueDate === "" || isValidIsoDate(trimmedDueDate);
  const saving = createTask.isPending || updateTask.isPending || queueing;
  const selectedProject = projects.find((project) => project.id === projectId) ?? null;
  const canSave =
    title.trim().length > 0 &&
    dueDateValid &&
    (task !== null || projectId !== null);
  const error =
    createTask.error ??
    updateTask.error ??
    archiveTask.error ??
    createReminder.error ??
    cancelReminder.error;
  const pendingReminders = task?.reminders.filter((reminder) => reminder.status === "pending") ?? [];
  const quickDates = [
    { label: "Today", value: todayIso },
    { label: "Tomorrow", value: addDaysIso(todayIso, 1) },
    { label: "Next Mon", value: getNextMondayIso(todayIso) },
  ];

  async function save(): Promise<void> {
    const trimmedTitle = title.trim();
    if (!trimmedTitle || !dueDateValid) return;
    if (projectId) void saveLastProjectId(projectId);

    if (task) {
      if (!online) return;
      updateTask.mutate(
        {
          taskId: task.id,
          input: {
            title: trimmedTitle,
            status: completed ? "done" : task.status === "done" ? "todo" : task.status,
            priority,
            dueDate: trimmedDueDate || null,
          },
        },
        { onSuccess: onClose },
      );
      return;
    }

    if (!projectId) return;
    const input = {
      title: trimmedTitle,
      projectId,
      goalId: null,
      description: null,
      blockedReason: null,
      status: completed ? ("done" as const) : ("todo" as const),
      priority,
      dueDate: trimmedDueDate || null,
      estimateMinutes: null,
    };

    if (!online) {
      setQueueing(true);
      try {
        await enqueueOutboxEntry("create-task", input);
        onClose();
      } finally {
        setQueueing(false);
      }
      return;
    }

    createTask.mutate(input, {
      onSuccess: onClose,
      onError: (error) => {
        const failure = classifyOutboxFailure(error);
        if (failure === "network") {
          void enqueueOutboxEntry("create-task", input).then(onClose);
        } else if (failure === "timeout") {
          // The server may have received it: never auto-retry a task create.
          void enqueueOutboxEntry("create-task", input, {
            status: "failed",
            uncertain: true,
            errorMessage: "No response from the server; retrying may duplicate it.",
          }).then(onClose);
        }
      },
    });
  }

  function addReminder() {
    if (!task) return;
    const timestamp = Date.parse(remindAt);
    if (!Number.isFinite(timestamp)) {
      setReminderError("Use an ISO date/time, e.g. 2026-12-08T09:00.");
      return;
    }
    setReminderError(null);
    createReminder.mutate(
      { taskId: task.id, remindAt: new Date(timestamp).toISOString() },
      { onSuccess: () => setRemindAt("") },
    );
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={[styles.overlay, { backgroundColor: colors.overlay }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss task form"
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
            <AppText variant="title">{task ? "Edit task" : "New task"}</AppText>
            <IconButton accessibilityLabel="Close task form" onPress={onClose}>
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
            <View style={{ gap: spacing.xs }}>
              <Input
                label="Title"
                value={title}
                onChangeText={setTitle}
                placeholder="What needs to happen?"
              />
            </View>

            <View style={{ gap: spacing.sm }}>
              <AppText variant="label" color={colors.muted}>
                Project
              </AppText>
              <Press
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel="Choose project"
                disabled={task !== null || projects.length === 0}
                onPress={() => setProjectPickerOpen(true)}
                style={[
                  styles.projectRow,
                  {
                    borderColor: colors.border,
                    borderRadius: radius.md,
                    backgroundColor: colors.subtle,
                    paddingHorizontal: spacing.md,
                  },
                ]}
              >
                <AppText variant="bodyLarge" numberOfLines={1} style={styles.projectName}>
                  {selectedProject?.name ?? "Choose a project"}
                </AppText>
                <ChevronDown color={colors.muted} size={18} />
              </Press>
              {projects.length === 0 ? (
                <AppText variant="meta" color={colors.muted}>
                  Create a project on the web before adding tasks.
                </AppText>
              ) : null}
            </View>

            <View style={{ gap: spacing.sm }}>
              <AppText variant="label" color={colors.muted}>
                Priority
              </AppText>
              <View style={styles.wrap}>
                {PRIORITIES.map((value) => (
                  <Chip
                    key={value}
                    label={value}
                    selected={priority === value}
                    onPress={() => setPriority(value)}
                  />
                ))}
              </View>
            </View>

            {task ? (
              <View style={{ gap: spacing.sm }}>
                <AppText variant="label" color={colors.muted}>
                  Completion
                </AppText>
                <View style={styles.wrap}>
                  <Chip label="Open" selected={!completed} onPress={() => setCompleted(false)} />
                  <Chip label="Done" selected={completed} onPress={() => setCompleted(true)} />
                </View>
              </View>
            ) : null}

            <View style={{ gap: spacing.sm }}>
              <AppText variant="label" color={colors.muted}>
                Due date
              </AppText>
              <View style={styles.wrap}>
                {quickDates.map((quick) => (
                  <Chip
                    key={quick.label}
                    label={quick.label}
                    selected={trimmedDueDate === quick.value}
                    onPress={() => setDueDate(quick.value)}
                  />
                ))}
                <Chip label="Clear" selected={trimmedDueDate === ""} onPress={() => setDueDate("")} />
              </View>
              <Input
                value={dueDate}
                onChangeText={setDueDate}
                placeholder="YYYY-MM-DD"
                autoCapitalize="none"
                autoCorrect={false}
              />
              {!dueDateValid ? (
                <AppText variant="meta" color={colors.danger}>
                  Use a valid date, e.g. 2026-12-08.
                </AppText>
              ) : null}
            </View>

            {task ? (
              <View style={{ gap: spacing.sm }}>
                <AppText variant="label" color={colors.muted}>
                  Reminder
                </AppText>
                {pendingReminders.map((reminder) => (
                  <View key={reminder.id} style={styles.reminderRow}>
                    <AppText variant="meta" style={{ flex: 1 }}>
                      {new Date(reminder.remindAt).toLocaleString()}
                    </AppText>
                    <Button
                      label="Cancel"
                      variant="ghost"
                      disabled={!online}
                      onPress={() =>
                        cancelReminder.mutate({ taskId: task.id, reminderId: reminder.id })
                      }
                    />
                  </View>
                ))}
                <View style={styles.wrap}>
                  <Chip
                    label="In 1h"
                    onPress={() => setRemindAt(computeQuickReminderIso("in1h"))}
                  />
                  <Chip
                    label="Tonight 8 PM"
                    onPress={() => setRemindAt(computeQuickReminderIso("tonight"))}
                  />
                  <Chip
                    label="Tomorrow 9 AM"
                    onPress={() => setRemindAt(computeQuickReminderIso("tomorrow9am"))}
                  />
                </View>
                <View style={styles.reminderRow}>
                  <View style={{ flex: 1 }}>
                    <Input
                      label="New reminder"
                      value={remindAt}
                      onChangeText={setRemindAt}
                      placeholder="2026-12-08T09:00"
                      autoCapitalize="none"
                    />
                  </View>
                  <Button label="Add" variant="secondary" disabled={!online} onPress={addReminder} />
                </View>
                {reminderError ? (
                  <AppText variant="meta" color={colors.danger}>
                    {reminderError}
                  </AppText>
                ) : null}
              </View>
            ) : null}

            {error ? (
              <AppText variant="meta" color={colors.danger}>
                {error instanceof Error ? error.message : "Something went wrong."}
              </AppText>
            ) : null}

            <Button
              label={saving ? "Saving…" : "Save task"}
              disabled={!canSave || saving || (task !== null && !online)}
              onPress={() => void save()}
              style={{ minHeight: 52 }}
            />

            {task && !online ? (
              <AppText variant="meta" color={colors.muted}>
                Connect to save changes to this task. New tasks are queued offline.
              </AppText>
            ) : null}

            {task ? (
              <Button
                label={archiveTask.isPending ? "Archiving…" : "Archive task"}
                variant="danger"
                disabled={archiveTask.isPending || !online}
                onPress={() => {
                  if (!task) return;
                  archiveTask.mutate(task.id, {
                    onSuccess: () => {
                      onArchived?.(task);
                      onClose();
                    },
                  });
                }}
              />
            ) : null}
          </ScrollView>
        </View>

        <ProjectPickerModal
          visible={projectPickerOpen}
          projects={projects}
          selectedId={projectId}
          onSelect={(projectId) => {
            projectTouched.current = true;
            setProjectId(projectId);
          }}
          onClose={() => setProjectPickerOpen(false)}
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
  projectRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
  },
  projectName: { flex: 1 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  reminderRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
});
