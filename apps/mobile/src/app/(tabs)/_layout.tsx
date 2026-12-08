import { Tabs, usePathname } from "expo-router";
import { Bell, ListTodo, NotebookPen, Timer } from "lucide-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MiniTimerBar } from "../../features/timer/MiniTimerBar";
import { useUnreadCount } from "../../features/notifications/queries";
import { useTheme } from "../../theme/tokens";

/** Tab bar content height on phones; the bar adds the safe-area inset. */
const TAB_BAR_BASE_HEIGHT = 56;

export default function TabsLayout() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const showMiniTimer = pathname !== "/timer";
  const unread = useUnreadCount();
  const unreadCount = unread.data?.unreadCount ?? 0;

  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colors.accent,
          tabBarInactiveTintColor: colors.muted,
          tabBarStyle: {
            backgroundColor: colors.surface,
            borderTopColor: colors.border,
            height: TAB_BAR_BASE_HEIGHT + insets.bottom,
            paddingBottom: insets.bottom,
            paddingTop: 6,
          },
          tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: "Tasks",
            tabBarIcon: ({ color, size }) => <ListTodo color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="notes"
          options={{
            title: "Notes",
            tabBarIcon: ({ color, size }) => <NotebookPen color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="timer"
          options={{
            title: "Timer",
            tabBarIcon: ({ color, size }) => <Timer color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="notifications"
          options={{
            title: "Notifications",
            tabBarIcon: ({ color, size }) => (
              <View>
                <Bell color={color} size={size} />
                {unreadCount > 0 ? (
                  <View
                    accessibilityLabel={`${unreadCount} unread notifications`}
                    style={{
                      position: "absolute",
                      top: -1,
                      right: -3,
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: colors.accent,
                    }}
                  />
                ) : null}
              </View>
            ),
          }}
        />
      </Tabs>
      {showMiniTimer ? (
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: insets.bottom + TAB_BAR_BASE_HEIGHT,
          }}
        >
          <MiniTimerBar />
        </View>
      ) : null}
    </View>
  );
}
