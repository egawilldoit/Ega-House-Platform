import { RotateCcw, Trash2 } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { AppText, IconButton } from "../../components/ui";
import {
  discardOutboxEntry,
  flushOutbox,
  retryOutboxEntry,
  type OutboxEntry,
} from "../../lib/outbox";
import { useTheme } from "../../theme/tokens";

function stateCopy(entry: OutboxEntry): { label: string; detail: string; danger: boolean } {
  if (entry.status === "pending") {
    return {
      label: "Queued",
      detail:
        entry.kind === "create-task"
          ? "Task sends when the connection returns."
          : "Note replays safely when online.",
      danger: false,
    };
  }

  if (entry.uncertain) {
    return {
      label: "Uncertain",
      detail: "No response from the server. Retrying may duplicate it.",
      danger: true,
    };
  }

  return {
    label: "Failed",
    detail: entry.errorMessage ?? "Could not sync. Retry or discard it.",
    danger: true,
  };
}

/** One durable capture with explicit 48dp Retry / Discard actions. */
export function QueuedOutboxRow({ entry }: { entry: OutboxEntry }) {
  const { colors, spacing, radius } = useTheme();
  const [busy, setBusy] = useState(false);
  const state = stateCopy(entry);

  async function retry(): Promise<void> {
    setBusy(true);
    try {
      await retryOutboxEntry(entry.id);
      await flushOutbox();
    } finally {
      setBusy(false);
    }
  }

  async function discard(): Promise<void> {
    setBusy(true);
    try {
      await discardOutboxEntry(entry.id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View
      style={[
        styles.row,
        {
          backgroundColor: colors.subtle,
          borderColor: colors.border,
          borderRadius: radius.md,
          padding: spacing.md,
          gap: spacing.sm,
        },
      ]}
    >
      <View style={styles.copy}>
        <AppText variant="bodyLarge" numberOfLines={1}>
          {entry.input.title}
        </AppText>
        <AppText
          variant="meta"
          color={state.danger ? colors.danger : colors.muted}
          numberOfLines={2}
        >
          {`${state.label} · ${state.detail}`}
        </AppText>
      </View>
      <IconButton
        accessibilityLabel={`Retry ${entry.input.title}`}
        disabled={busy}
        haptic="light"
        onPress={() => void retry()}
      >
        <RotateCcw color={colors.foreground} size={18} />
      </IconButton>
      <IconButton
        accessibilityLabel={`Discard ${entry.input.title}`}
        disabled={busy}
        haptic="medium"
        onPress={() => void discard()}
      >
        <Trash2 color={colors.danger} size={18} />
      </IconButton>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", borderWidth: 1 },
  copy: { flex: 1, gap: 2 },
});
