import { Timer } from "lucide-react-native";
import { View } from "react-native";

import { AppText, EmptyState, Screen } from "../../components/ui";
import { useTheme } from "../../theme/tokens";

export default function TimerScreen() {
  const { colors, spacing } = useTheme();

  return (
    <Screen>
      <View style={{ marginBottom: spacing.lg }}>
        <AppText variant="page">Timer</AppText>
      </View>
      <EmptyState
        icon={<Timer color={colors.muted} size={32} />}
        title="No timer running"
        description="Focus sessions and the ongoing notification arrive in Phase 3."
      />
    </Screen>
  );
}
