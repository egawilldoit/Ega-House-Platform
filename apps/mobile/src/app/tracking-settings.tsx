import { getLocalDateInTimezone } from "@ega/domain/time-context";
import { DEFAULT_WORK_SCHEDULE, type WorkSchedule } from "@ega/domain/tracking";
import { useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { useEffect, useState } from "react";
import { AppState, Linking, ScrollView, StyleSheet, Switch, View } from "react-native";

import {
  AppText,
  Button,
  Chip,
  IconButton,
  Input,
  Screen,
} from "../../components/ui";
import { syncTracking } from "../../background/trackingSync";
import { queryClient } from "../../lib/query-client";
import { useTheme } from "../../theme/tokens";
import {
  getNotificationPermissionState,
  type NotificationPermissionState,
} from "../../features/notifications/timerNotificationService";
import {
  getDeviceTimezone,
  getTrackingSettings,
  isValidWorkHours,
  toggleWorkWeekday,
  updateTrackingSettings,
  type TrackingSettings,
} from "../../features/tracking/settings";

const WEEKDAYS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 7, label: "Sun" },
] as const;

const NUDGE_OPTIONS = [30, 45, 60, 90] as const;
const LONG_SESSION_OPTIONS = [60, 120, 180] as const;

function permissionLabel(state: NotificationPermissionState): string {
  switch (state) {
    case "granted":
      return "Granted";
    case "denied":
      return "Denied";
    case "undetermined":
      return "Not asked yet";
    case "unavailable":
      return "Unavailable";
  }
}

export default function TrackingSettingsScreen() {
  const { colors, spacing, radius } = useTheme();
  const router = useRouter();
  const timezone = getDeviceTimezone();
  const todayIso = getLocalDateInTimezone(new Date(), timezone);
  const [draft, setDraft] = useState<TrackingSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermissionState>("undetermined");

  useEffect(() => {
    let cancelled = false;
    void getTrackingSettings()
      .then((loaded) => {
        if (cancelled) return;
        setDraft({
          ...loaded,
          mutedDate: loaded.mutedDate === todayIso ? todayIso : null,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "Could not load settings.");
      });
    return () => {
      cancelled = true;
    };
  }, [todayIso]);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void getNotificationPermissionState().then((next) => {
        if (active) setPermission(next);
      });
    };
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const schedule: WorkSchedule = draft?.schedule ?? DEFAULT_WORK_SCHEDULE;
  const scheduleValid = isValidWorkHours(schedule.start, schedule.end);
  const notWorkingToday = draft?.mutedDate === todayIso;

  function updateSchedule(patch: Partial<WorkSchedule>): void {
    setDraft((current) =>
      current ? { ...current, schedule: { ...current.schedule, ...patch } } : current,
    );
    setSaved(false);
  }

  function toggleWeekday(day: number): void {
    setDraft((current) =>
      current
        ? { ...current, schedule: toggleWorkWeekday(current.schedule, day) }
        : current,
    );
    setSaved(false);
  }

  async function save(): Promise<void> {
    if (!draft || !scheduleValid) return;
    setSaving(true);
    setSaved(false);
    setSaveError(null);
    try {
      const updated = await updateTrackingSettings({
        enabled: draft.enabled,
        schedule: {
          ...draft.schedule,
          start: draft.schedule.start.trim(),
          end: draft.schedule.end.trim(),
        },
        mutedDate: draft.mutedDate === todayIso ? todayIso : null,
      });
      await syncTracking();
      setDraft({
        ...updated,
        mutedDate: updated.mutedDate === todayIso ? todayIso : null,
      });
      await queryClient.invalidateQueries({ queryKey: ["tracking"] });
      setSaved(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen padded={false}>
      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: 120 }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.titleRow, { gap: spacing.sm }]}>
          <IconButton accessibilityLabel="Back" onPress={() => router.back()}>
            <ArrowLeft color={colors.foreground} size={22} />
          </IconButton>
          <AppText variant="page" numberOfLines={1} adjustsFontSizeToFit style={styles.title}>
            Tracking settings
          </AppText>
        </View>

        {loadError ? (
          <AppText variant="meta" color={colors.danger}>
            {loadError}
          </AppText>
        ) : null}

        {!draft ? (
          <AppText variant="meta" color={colors.muted}>
            Loading settings…
          </AppText>
        ) : (
          <>
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  borderRadius: radius.lg,
                  padding: spacing.lg,
                  gap: spacing.md,
                },
              ]}
            >
              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <AppText variant="bodyLarge">Reminders</AppText>
                  <AppText variant="meta" color={colors.muted}>
                    Nudge me when work hours pass without a timer.
                  </AppText>
                </View>
                <Switch
                  accessibilityLabel="Tracking reminders"
                  value={draft.enabled}
                  onValueChange={(enabled) => {
                    setDraft((current) => (current ? { ...current, enabled } : current));
                    setSaved(false);
                  }}
                  trackColor={{ false: colors.borderStrong, true: colors.accent }}
                  thumbColor={colors.surface}
                />
              </View>
            </View>

            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  borderRadius: radius.lg,
                  padding: spacing.lg,
                  gap: spacing.md,
                },
              ]}
            >
              <View style={{ gap: spacing.sm }}>
                <AppText variant="label" color={colors.muted}>
                  Work days
                </AppText>
                <View style={styles.wrap}>
                  {WEEKDAYS.map((weekday) => (
                    <Chip
                      key={weekday.day}
                      label={weekday.label}
                      selected={schedule.weekdays.includes(weekday.day)}
                      onPress={() => toggleWeekday(weekday.day)}
                    />
                  ))}
                </View>
              </View>

              <View style={{ gap: spacing.sm }}>
                <AppText variant="label" color={colors.muted}>
                  Work hours
                </AppText>
                <View style={styles.timeRow}>
                  <View style={styles.timeField}>
                    <Input
                      label="Start"
                      value={schedule.start}
                      onChangeText={(start) => updateSchedule({ start })}
                      placeholder="09:00"
                      autoCapitalize="none"
                      autoCorrect={false}
                      maxLength={5}
                    />
                  </View>
                  <View style={styles.timeField}>
                    <Input
                      label="End"
                      value={schedule.end}
                      onChangeText={(end) => updateSchedule({ end })}
                      placeholder="18:00"
                      autoCapitalize="none"
                      autoCorrect={false}
                      maxLength={5}
                    />
                  </View>
                </View>
                {!scheduleValid ? (
                  <AppText variant="meta" color={colors.danger}>
                    Use HH:MM and make end after start.
                  </AppText>
                ) : null}
              </View>

              <View style={{ gap: spacing.sm }}>
                <AppText variant="label" color={colors.muted}>
                  Nudge interval
                </AppText>
                <View style={styles.wrap}>
                  {NUDGE_OPTIONS.map((minutes) => (
                    <Chip
                      key={minutes}
                      label={`${minutes} min`}
                      selected={schedule.nudgeMinutes === minutes}
                      onPress={() => {
                        updateSchedule({ nudgeMinutes: minutes });
                      }}
                    />
                  ))}
                </View>
              </View>

              <View style={{ gap: spacing.sm }}>
                <AppText variant="label" color={colors.muted}>
                  Long-session check
                </AppText>
                <View style={styles.wrap}>
                  {LONG_SESSION_OPTIONS.map((minutes) => (
                    <Chip
                      key={minutes}
                      label={`${minutes} min`}
                      selected={schedule.longSessionMinutes === minutes}
                      onPress={() => {
                        updateSchedule({ longSessionMinutes: minutes });
                      }}
                    />
                  ))}
                </View>
              </View>
            </View>

            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  borderRadius: radius.lg,
                  padding: spacing.lg,
                  gap: spacing.md,
                },
              ]}
            >
              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <AppText variant="bodyLarge">Not working today</AppText>
                  <AppText variant="meta" color={colors.muted}>
                    Mutes reminders and untracked gaps for today.
                  </AppText>
                </View>
                <Switch
                  accessibilityLabel="Not working today"
                  value={notWorkingToday}
                  onValueChange={(checked) => {
                    setDraft((current) =>
                      current ? { ...current, mutedDate: checked ? todayIso : null } : current,
                    );
                    setSaved(false);
                  }}
                  trackColor={{ false: colors.borderStrong, true: colors.accent }}
                  thumbColor={colors.surface}
                />
              </View>
            </View>

            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  borderRadius: radius.lg,
                  padding: spacing.lg,
                  gap: spacing.md,
                },
              ]}
            >
              <View style={{ gap: spacing.xs }}>
                <AppText variant="label" color={colors.muted}>
                  Notifications
                </AppText>
                <AppText variant="bodyLarge">
                  Permission: {permissionLabel(permission)}
                </AppText>
                <AppText variant="meta" color={colors.muted}>
                  Set battery use to Unrestricted so Android does not delay reminders.
                </AppText>
              </View>
              <Button
                label="Open system settings"
                variant="secondary"
                onPress={() => {
                  void Linking.openSettings().catch(() => undefined);
                }}
              />
            </View>

            {saveError ? (
              <AppText variant="meta" color={colors.danger}>
                {saveError}
              </AppText>
            ) : null}
            {saved ? (
              <AppText variant="meta" color={colors.success}>
                Settings saved.
              </AppText>
            ) : null}

            <Button
              label={saving ? "Saving…" : "Save settings"}
              disabled={saving || !scheduleValid}
              onPress={() => void save()}
              style={{ minHeight: 52 }}
            />
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center" },
  title: { flex: 1 },
  card: { borderWidth: 1 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  switchCopy: { flex: 1, gap: 2 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  timeRow: { flexDirection: "row", gap: 12 },
  timeField: { flex: 1 },
});
