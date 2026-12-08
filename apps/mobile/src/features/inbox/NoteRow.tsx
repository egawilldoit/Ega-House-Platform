import type { InboxItem } from "@ega/contracts/inbox";
import { NotebookPen } from "lucide-react-native";
import { StyleSheet, View } from "react-native";

import { AppText, Press } from "../../components/ui";
import { useTheme } from "../../theme/tokens";

function priorityColor(
  priority: InboxItem["priority"],
  colors: ReturnType<typeof useTheme>["colors"],
): string | null {
  if (priority === "urgent") return colors.urgent;
  if (priority === "high") return colors.danger;
  if (priority === "medium") return colors.warning;
  if (priority === "low") return colors.faint;
  return null;
}

function formatNoteDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Editorial note row: title, a two-line snippet, quiet project and date. */
export function NoteRow({
  note,
  onPress,
}: {
  note: InboxItem;
  onPress: (note: InboxItem) => void;
}) {
  const { colors, spacing, radius } = useTheme();
  const dot = priorityColor(note.priority, colors);
  const metadata = [note.projectName, formatNoteDate(note.updatedAt)]
    .filter(Boolean)
    .join(" · ");

  return (
    <Press
      haptic="none"
      accessibilityRole="button"
      accessibilityLabel={`Edit note ${note.title}`}
      onPress={() => onPress(note)}
      style={[styles.row, { borderBottomColor: colors.border, gap: spacing.xs }]}
    >
      <View style={[styles.titleRow, { gap: spacing.sm }]}>
        <AppText variant="bodyLarge" numberOfLines={1} style={styles.title}>
          {note.title}
        </AppText>
        {dot ? (
          <View style={[styles.priority, { backgroundColor: dot, borderRadius: radius.pill }]} />
        ) : null}
      </View>
      {note.body ? (
        <AppText variant="meta" color={colors.muted} numberOfLines={2}>
          {note.body}
        </AppText>
      ) : null}
      <View style={[styles.metaRow, { gap: spacing.xs }]}>
        <NotebookPen color={colors.faint} size={12} />
        <AppText variant="micro" color={colors.muted} numberOfLines={1}>
          {metadata}
        </AppText>
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 64,
    justifyContent: "center",
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleRow: { flexDirection: "row", alignItems: "center" },
  title: { flex: 1 },
  priority: { width: 6, height: 6 },
  metaRow: { flexDirection: "row", alignItems: "center" },
});
