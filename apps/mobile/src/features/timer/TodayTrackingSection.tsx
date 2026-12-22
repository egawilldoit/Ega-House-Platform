import { StyleSheet, View } from "react-native";

import {
  AppText,
  Button,
  LeaderRow,
  ListRow,
  SkeletonRow,
} from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import type { TodayGapView, TodayTrackingView } from "../tracking/today";

const SKELETON_ROWS = [0, 1] as const;

export function TodayTrackingSection({
  view,
  summaryLabel,
  loading,
  errorMessage,
  online,
  onLogSession,
  onAddGap,
}: {
  view: TodayTrackingView;
  summaryLabel: string | null;
  loading: boolean;
  errorMessage: string | null;
  online: boolean;
  onLogSession: () => void;
  onAddGap: (gap: TodayGapView) => void;
}) {
  const { colors, spacing, radius } = useTheme();

  return (
    <View style={{ gap: spacing.lg }}>
      <View style={{ gap: spacing.sm }}>
        <View style={styles.headerRow}>
          <AppText variant="section" color={colors.muted}>
            Today
          </AppText>
          <Button
            label="Log past session"
            variant="ghost"
            accessibilityLabel="Log a past session"
            onPress={onLogSession}
            style={styles.headerButton}
          />
        </View>

        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderRadius: radius.lg,
              padding: spacing.md,
              gap: spacing.sm,
            },
          ]}
        >
          <LeaderRow label="Tracked today" value={summaryLabel ?? "—"} accent />
          {loading ? (
            <View accessibilityLabel="Loading today's sessions">
              {SKELETON_ROWS.map((row) => (
                <SkeletonRow key={row} />
              ))}
            </View>
          ) : errorMessage ? (
            <AppText variant="meta" color={colors.danger}>
              {errorMessage}
            </AppText>
          ) : view.sessions.length === 0 ? (
            <AppText variant="meta" color={colors.muted}>
              No sessions logged today.
            </AppText>
          ) : (
            view.sessions.map((session) => (
              <ListRow
                key={session.id}
                title={session.taskTitle}
                subtitle={`${session.startLabel}–${session.endLabel}${
                  session.projectName ? ` · ${session.projectName}` : ""
                }`}
                trailing={
                  <AppText variant="meta" color={session.running ? colors.accent : colors.muted}>
                    {session.running ? "Running" : session.durationLabel}
                  </AppText>
                }
              />
            ))
          )}
          {!online ? (
            <AppText variant="meta" color={colors.muted}>
              Offline — showing the last saved sessions.
            </AppText>
          ) : null}
        </View>
      </View>

      {view.isWorkDay ? (
        <View style={{ gap: spacing.sm }}>
          <AppText variant="label" color={colors.muted}>
            Untracked work hours
          </AppText>
          {view.gaps.length === 0 ? (
            <AppText variant="meta" color={colors.muted}>
              {"No gaps in today's work hours."}
            </AppText>
          ) : (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  borderRadius: radius.lg,
                  paddingHorizontal: spacing.md,
                },
              ]}
            >
              {view.gaps.map((gap) => (
                <ListRow
                  key={gap.key}
                  title={gap.label}
                  subtitle={`${gap.durationLabel} untracked`}
                  trailing={
                    <Button
                      label="Add"
                      variant="secondary"
                      accessibilityLabel={`Add session for ${gap.label}`}
                      onPress={() => onAddGap(gap)}
                      style={styles.addButton}
                    />
                  }
                />
              ))}
            </View>
          )}
        </View>
      ) : (
        <AppText variant="meta" color={colors.muted}>
          No work hours scheduled for today.
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerButton: { minHeight: 44, paddingHorizontal: 12 },
  card: { borderWidth: 1 },
  addButton: { minHeight: 44, paddingHorizontal: 16 },
});
