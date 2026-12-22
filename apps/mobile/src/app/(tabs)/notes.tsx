import type { InboxItem } from "@ega/contracts/inbox";
import { useLocalSearchParams } from "expo-router";
import { NotebookPen, Plus, X } from "lucide-react-native";
import { useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";

import {
  AppText,
  Button,
  EmptyState,
  IconButton,
  Press,
  Screen,
  SearchBar,
  SegmentedControl,
  SkeletonRow,
} from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import { NoteFormSheet } from "../../features/inbox/NoteFormSheet";
import { NoteRow } from "../../features/inbox/NoteRow";
import { useRestoreInboxItem } from "../../features/inbox/mutations";
import { useInboxItems, type InboxView } from "../../features/inbox/queries";
import { OutboxStatusPill } from "../../features/outbox/OutboxStatusPill";
import { QueuedOutboxRow } from "../../features/outbox/QueuedOutboxRow";
import { useOutboxEntries } from "../../features/outbox/useOutbox";
import { useTimerWorkspace } from "../../features/timer/useTimer";
import { usePullRefresh } from "../../lib/usePullRefresh";

const VIEWS = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
] as const satisfies readonly { value: InboxView; label: string }[];

const SKELETON_ROWS = [0, 1, 2, 3] as const;
const UNDO_WINDOW_MS = 6_000;

function NoteUndoBanner({
  title,
  bottomOffset,
  onUndo,
  onDismiss,
}: {
  title: string;
  bottomOffset: number;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  const { colors, spacing, radius } = useTheme();

  useEffect(() => {
    const timeout = setTimeout(onDismiss, UNDO_WINDOW_MS);
    return () => clearTimeout(timeout);
  }, [title, onDismiss]);

  return (
    <View
      style={[
        styles.banner,
        {
          bottom: bottomOffset,
          backgroundColor: colors.elevated,
          borderColor: colors.border,
          borderRadius: radius.md,
          padding: spacing.md,
          gap: spacing.sm,
        },
      ]}
    >
      <AppText variant="body" numberOfLines={1} style={styles.bannerCopy}>
        Archived “{title}”
      </AppText>
      <Button label="Undo" variant="ghost" onPress={onUndo} style={styles.bannerAction} />
    </View>
  );
}

export default function NotesScreen() {
  const { colors, spacing, radius } = useTheme();
  const [view, setView] = useState<InboxView>("active");
  const [search, setSearch] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<InboxItem | null>(null);
  const [archivedNote, setArchivedNote] = useState<InboxItem | null>(null);
  const [convertedTitle, setConvertedTitle] = useState<string | null>(null);
  const { compose } = useLocalSearchParams<{ compose?: string }>();
  const lastComposeRef = useRef<string | null>(null);

  // Widget "+ Note" deep link: open the creator once per compose nonce.
  useEffect(() => {
    if (!compose || compose === lastComposeRef.current) return;
    lastComposeRef.current = compose;
    setEditing(null);
    setSheetOpen(true);
  }, [compose]);

  const deferredSearch = useDeferredValue(search);
  const inboxQuery = useInboxItems(view, deferredSearch);
  const pull = usePullRefresh(inboxQuery.refetch);
  const outboxEntries = useOutboxEntries().filter((entry) => entry.kind === "create-note");
  const restoreNote = useRestoreInboxItem();
  const workspaceQuery = useTimerWorkspace();
  const activeSession = workspaceQuery.data?.activeSession ?? null;

  const notes = inboxQuery.data?.items ?? [];
  const total = inboxQuery.data?.total ?? notes.length;
  const projects = inboxQuery.data?.projects ?? [];

  const openCreate = useCallback(() => {
    setEditing(null);
    setSheetOpen(true);
  }, []);

  const openEdit = useCallback((note: InboxItem) => {
    setEditing(note);
    setSheetOpen(true);
  }, []);

  const dismissArchived = useCallback(() => setArchivedNote(null), []);

  return (
    <Screen padded={false}>
      <FlatList
        data={notes}
        keyExtractor={(note) => note.id}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        renderItem={({ item }) => <NoteRow note={item} onPress={openEdit} />}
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
            <View style={styles.titleRow}>
              <AppText variant="page">Notes</AppText>
              <AppText variant="meta" color={colors.muted}>
                {total}
              </AppText>
            </View>
            <SegmentedControl options={VIEWS} value={view} onChange={setView} />
            <SearchBar
              value={search}
              onChangeText={setSearch}
              placeholder="Search notes"
            />
            <OutboxStatusPill entries={outboxEntries} />
            {outboxEntries.map((entry) => (
              <QueuedOutboxRow key={entry.id} entry={entry} />
            ))}
            {convertedTitle ? (
              <View style={[styles.feedback, { gap: spacing.xs }]}>
                <AppText variant="meta" color={colors.accent} numberOfLines={2} style={styles.feedbackCopy}>
                  Moved “{convertedTitle}” to Tasks
                </AppText>
                <IconButton
                  accessibilityLabel="Dismiss conversion message"
                  onPress={() => setConvertedTitle(null)}
                >
                  <X color={colors.accent} size={16} />
                </IconButton>
              </View>
            ) : null}
            {inboxQuery.error ? (
              <AppText variant="meta" color={colors.danger}>
                {inboxQuery.error.message}
              </AppText>
            ) : null}
            {restoreNote.error ? (
              <AppText variant="meta" color={colors.danger}>
                {restoreNote.error.message}
              </AppText>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          inboxQuery.isLoading ? (
            <View accessibilityLabel="Loading notes">
              {SKELETON_ROWS.map((row) => (
                <SkeletonRow key={row} />
              ))}
            </View>
          ) : (
            <EmptyState
              icon={<NotebookPen color={colors.muted} size={26} />}
              title={
                search.trim()
                  ? "No matches"
                  : view === "archived"
                    ? "Nothing archived"
                    : "No notes yet"
              }
              description={
                search.trim()
                  ? "Try a different word or clear the search."
                  : view === "archived"
                    ? "Archived notes wait here until you restore them."
                    : "Capture an idea, then convert it to a task when it is ready."
              }
            />
          )
        }
      />

      {archivedNote ? (
        <NoteUndoBanner
          title={archivedNote.title}
          bottomOffset={activeSession ? 76 : 16}
          onUndo={() =>
            restoreNote.mutate(archivedNote.id, { onSuccess: dismissArchived })
          }
          onDismiss={dismissArchived}
        />
      ) : null}

      {archivedNote ? null : (
        <Press
          haptic="light"
          accessibilityRole="button"
          accessibilityLabel="Add note"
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

      <NoteFormSheet
        visible={sheetOpen}
        note={editing}
        projects={projects}
        onArchived={setArchivedNote}
        onConverted={setConvertedTitle}
        onClose={() => setSheetOpen(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  feedback: { flexDirection: "row", alignItems: "center" },
  feedbackCopy: { flex: 1 },
  banner: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
  },
  bannerCopy: { flex: 1 },
  bannerAction: { minHeight: 48, paddingHorizontal: 12 },
  fab: {
    position: "absolute",
    right: 20,
    width: 56,
    height: 56,
    alignItems: "center",
    justifyContent: "center",
  },
});
