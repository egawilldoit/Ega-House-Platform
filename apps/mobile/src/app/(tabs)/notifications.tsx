import { Bell } from "lucide-react-native";
import { View } from "react-native";

import { AppText, EmptyState, Screen } from "../../components/ui";
import { useTheme } from "../../theme/tokens";

export default function NotificationsScreen() {
  const { colors, spacing } = useTheme();

  return (
    <Screen>
      <View style={{ marginBottom: spacing.lg }}>
        <AppText variant="page">Notifications</AppText>
      </View>
      <EmptyState
        icon={<Bell color={colors.muted} size={32} />}
        title="Nothing to review"
        description="Push registration and the notification inbox arrive in a later phase."
      />
    </Screen>
  );
}
