import type { MobileTaskProject } from "@ega/contracts/mobile";
import type { InboxItem, InboxPriority, InboxProjectOption, ManualInboxStatus } from "@ega/contracts/inbox";
import { isManualInboxStatus } from "@ega/domain";
import { ChevronDown, X } from "lucide-react-native";
import { useEffect, useState } from "react";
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
import { ProjectPickerModal } from "../tasks/ProjectPickerModal";
import {
  createInboxIdempotencyKey,
  useArchiveInboxItem,
  useConvertInboxItem,
  useCreateInboxItem,
  useRestoreInboxItem,
  useUpdateInboxItem,
} from "./mutations";

const PRIORITIES: InboxPriority[] = ["low", "medium", "high", "urgent"];

export function NoteFormSheet({
  visible,
  note,
  projects,
  onArchived,
  onConverted,
  onClose,
}: {
  visible: boolean;
  note: InboxItem | null;
  projects: InboxProjectOption[];
  onArchived?: (note: InboxItem) => void;
  onConverted?: (taskTitle: string) => void;
  onClose: () => void;
}) {
  const { colors, spacing, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const online = useOnlineStatus();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [priority, setPriority] = useState<InboxPriority | null>(null);
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const [queueing, setQueueing] = useState(false);

  const createNote = useCreateInboxItem();
  const updateNote = useUpdateInboxItem();
  const archiveNote = useArchiveInboxItem();
  const restoreNote = useRestoreInboxItem();
  const convertNote = useConvertInboxItem();

  const resetCreate = createNote.reset;
  const resetUpdate = updateNote.reset;
  const resetArchive = archiveNote.reset;
  const resetRestore = restoreNote.reset;
  const resetConvert = convertNote.reset;

  useEffect(() => {
    if (!visible) return;
    resetCreate();
    resetUpdate();
    resetArchive();
    resetRestore();
    resetConvert();
    setTitle(note?.title ?? "");
    setBody(note?.body ?? "");
    setProjectId(note?.projectId ?? null);
    setPriority(note?.priority ?? null);
    setProjectPickerOpen(false);
    setQueueing(false);
  }, [note, visible, resetCreate, resetUpdate, resetArchive, resetRestore, resetConvert]);

  const trimmedTitle = title.trim();
  const trimmedBody = body.trim();
  const saving = createNote.isPending || updateNote.isPending || queueing;
  const busy =
    saving || archiveNote.isPending || restoreNote.isPending || convertNote.isPending;
  const archived = note?.status === "archived";
  const manualStatus: ManualInboxStatus = isManualInboxStatus(note?.status ?? "")
    ? (note!.status as ManualInboxStatus)
    : "inbox";
  const error =
    createNote.error ??
    updateNote.error ??
    archiveNote.error ??
    restoreNote.error ??
    convertNote.error;
  const pickerProjects: MobileTaskProject[] = projects.map((project) => ({
    id: project.id,
    name: project.name,
    slug: null,
  }));
  const selectedProject = projects.find((project) => project.id === projectId) ?? null;

  async function save(): Promise<void> {
    if (!trimmedTitle) return;
    if (note) {
      if (!online) return;
      updateNote.mutate(
        {
          id: note.id,
          input: {
            title: trimmedTitle,
            body: trimmedBody || null,
            projectId,
            priority,
            status: manualStatus,
          },
        },
        { onSuccess: onClose },
      );
      return;
    }

    const input = {
      title: trimmedTitle,
      body: trimmedBody || null,
      projectId,
      priority,
    };
    const idempotencyKey = createInboxIdempotencyKey();

    if (!online) {
      setQueueing(true);
      try {
        await enqueueOutboxEntry("create-note", input, { idempotencyKey });
        onClose();
      } finally {
        setQueueing(false);
      }
      return;
    }

    createNote.mutate(
      { input, idempotencyKey },
      {
        onSuccess: onClose,
        onError: (error) => {
          const failure = classifyOutboxFailure(error);
          // A note replay with the same key is safe after network or timeout.
          if (failure === "network" || failure === "timeout") {
            void enqueueOutboxEntry("create-note", input, { idempotencyKey }).then(onClose);
          }
        },
      },
    );
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={[styles.overlay, { backgroundColor: colors.overlay }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss note form"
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
            <AppText variant="title">{note ? "Edit note" : "New note"}</AppText>
            <IconButton accessibilityLabel="Close note form" onPress={onClose}>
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
            <Input
              label="Title"
              value={title}
              onChangeText={setTitle}
              placeholder="What is on your mind?"
            />

            <Input
              label="Body"
              value={body}
              onChangeText={setBody}
              placeholder="Add detail…"
              multiline
              style={{ minHeight: 120, textAlignVertical: "top", paddingTop: spacing.md }}
            />

            <View style={{ gap: spacing.sm }}>
              <AppText variant="label" color={colors.muted}>
                Project
              </AppText>
              <Press
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel="Choose project"
                disabled={projects.length === 0}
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
                  {selectedProject?.name ?? "No project"}
                </AppText>
                <ChevronDown color={colors.muted} size={18} />
              </Press>
            </View>

            <View style={{ gap: spacing.sm }}>
              <AppText variant="label" color={colors.muted}>
                Priority
              </AppText>
              <View style={styles.wrap}>
                <Chip
                  label="None"
                  selected={priority === null}
                  onPress={() => setPriority(null)}
                />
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

            {error ? (
              <AppText variant="meta" color={colors.danger}>
                {error instanceof Error ? error.message : "Something went wrong."}
              </AppText>
            ) : null}

            <Button
              label={saving ? "Saving…" : "Save note"}
              disabled={!trimmedTitle || busy || (note !== null && !online)}
              onPress={() => void save()}
              style={{ minHeight: 52 }}
            />

            {note && !online ? (
              <AppText variant="meta" color={colors.muted}>
                Connect to edit this note. New notes are queued offline.
              </AppText>
            ) : null}

            {note ? (
              <View style={{ gap: spacing.sm }}>
                <Button
                  label={convertNote.isPending ? "Converting…" : "Convert to task"}
                  variant="accent"
                  disabled={busy || !online}
                  onPress={() =>
                    convertNote.mutate(note.id, {
                      onSuccess: (result) => {
                        onConverted?.(result.task.title);
                        onClose();
                      },
                    })
                  }
                />
                {archived ? (
                  <Button
                    label={restoreNote.isPending ? "Restoring…" : "Restore note"}
                    variant="secondary"
                    disabled={busy || !online}
                    onPress={() => restoreNote.mutate(note.id, { onSuccess: onClose })}
                  />
                ) : (
                  <Button
                    label={archiveNote.isPending ? "Archiving…" : "Archive note"}
                    variant="danger"
                    disabled={busy || !online}
                    onPress={() =>
                      archiveNote.mutate(note.id, {
                        onSuccess: () => {
                          onArchived?.(note);
                          onClose();
                        },
                      })
                    }
                  />
                )}
              </View>
            ) : null}
          </ScrollView>
        </View>

        <ProjectPickerModal
          visible={projectPickerOpen}
          projects={pickerProjects}
          selectedId={projectId}
          onSelect={setProjectId}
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
});
