import { ListTodo } from "lucide-react-native";
import { View } from "react-native";

import { AppText, Chip, EmptyState, Screen } from "../../components/ui";
import { useTheme } from "../../theme/tokens";

export default function TasksScreen() {
  const { colors, spacing } = useTheme();

  return (
    <Screen>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.lg }}>
        <AppText variant="page">Tasks</AppText>
        <Chip label="Phase 0" tone="accent" />
      </View>
      <EmptyState
        icon={<ListTodo color={colors.muted} size={32} />}
        title="No tasks yet"
        description="Task list and CRUD arrive in Phase 2, backed by @ega/api-client."
      />
    </Screen>
  );
}
