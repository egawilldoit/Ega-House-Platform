import { Tabs, usePathname } from "expo-router";
import { Bell, ListTodo, Timer } from "lucide-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MiniTimerBar } from "../../features/timer/MiniTimerBar";
import { useTheme } from "../../theme/tokens";

/** Default bottom-tabs height on phones; the tab bar adds the safe-area inset. */
const TAB_BAR_BASE_HEIGHT = 49;

export default function TabsLayout() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const showMiniTimer = pathname !== "/timer";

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
            tabBarIcon: ({ color, size }) => <Bell color={color} size={size} />,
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
