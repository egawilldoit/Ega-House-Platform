import type { Notification } from "@ega/contracts/notifications";
import { Bell } from "lucide-react-native";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";

import { AppText, Button, Chip, EmptyState, Screen } from "../../components/ui";
import { useTheme } from "../../theme/tokens";
import { useLogout } from "../../features/auth/useLogout";
import { useMarkAllRead, useMarkRead, useNotifications, useUnreadCount } from "../../features/notifications/queries";
import { usePullRefresh } from "../../lib/usePullRefresh";

export default function NotificationsScreen() {
  const { colors, spacing, radius } = useTheme();
  const list = useNotifications();
  const pull = usePullRefresh(list.refetch);
  const unread = useUnreadCount();
  const markRead = useMarkRead();
  const markAllRead = useMarkAllRead();
  const logout = useLogout();

  const notifications = list.data?.notifications ?? [];
  const unreadCount = unread.data?.unreadCount ?? 0;

  const renderItem = ({ item }: { item: Notification }) => {
    const isUnread = item.readAt === null;
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          if (isUnread) markRead.mutate(item.id);
        }}
        style={({ pressed }) => [
          styles.row,
          {
            borderBottomColor: colors.border,
            backgroundColor: pressed ? colors.pressed : "transparent",
            paddingVertical: spacing.md,
            gap: spacing.sm,
          },
        ]}
      >
        <View
          style={[
            styles.dot,
            { backgroundColor: isUnread ? colors.accent : "transparent", borderRadius: radius.pill },
          ]}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyLarge">{item.title}</AppText>
          {item.body ? (
            <AppText variant="meta" color={colors.muted} numberOfLines={2}>
              {item.body}
            </AppText>
          ) : null}
          <AppText variant="micro" color={colors.muted}>
            {new Date(item.createdAt).toLocaleString()}
          </AppText>
        </View>
      </Pressable>
    );
  };

  return (
    <Screen padded={false}>
      <FlatList
        data={notifications}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: 120 }}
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
              <AppText variant="page">Notifications</AppText>
              <Chip label={`${unreadCount} unread`} tone={unreadCount > 0 ? "accent" : "neutral"} />
            </View>
            <Button
              label={markAllRead.isPending ? "Marking…" : "Mark all read"}
              variant="secondary"
              disabled={unreadCount === 0 || markAllRead.isPending}
              onPress={() => markAllRead.mutate()}
            />
            {list.error ? (
              <AppText variant="meta" color={colors.danger}>
                {list.error.message}
              </AppText>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          list.isLoading ? (
            <EmptyState title="Loading notifications…" />
          ) : (
            <EmptyState
              icon={<Bell color={colors.muted} size={30} />}
              title="Nothing to review"
              description="Push reminders and timer updates land here."
            />
          )
        }
        ListFooterComponent={
          <View style={{ marginTop: spacing.xl }}>
            {logout.error ? (
              <AppText variant="meta" color={colors.danger}>
                {logout.error.message}
              </AppText>
            ) : null}
            <Button
              label={logout.isPending ? "Logging out…" : "Log out"}
              variant="secondary"
              disabled={logout.isPending}
              onPress={() => logout.mutate()}
            />
          </View>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "flex-start",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dot: { width: 8, height: 8, marginTop: 8 },
});
