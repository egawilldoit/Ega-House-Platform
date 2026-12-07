import { useState } from "react";
import { View } from "react-native";

import { AppText, Button, Input, Screen } from "../components/ui";
import { useTheme } from "../theme/tokens";

export default function SignInScreen() {
  const { colors, spacing } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  return (
    <Screen>
      <View style={{ flex: 1, justifyContent: "center", gap: spacing.lg }}>
        <View style={{ gap: spacing.xs }}>
          <AppText variant="page">EGA House</AppText>
          <AppText variant="body" color={colors.muted}>
            Sign in to reach your tasks, timer, and notifications.
          </AppText>
        </View>

        <Input
          label="Email"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          placeholder="you@example.com"
        />
        <Input
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="current-password"
          placeholder="Password"
        />

        <Button label="Sign in" disabled onPress={() => {}} />
        <AppText variant="meta" color={colors.muted}>
          Authentication and Tasks CRUD arrive in Phase 2.
        </AppText>
      </View>
    </Screen>
  );
}
