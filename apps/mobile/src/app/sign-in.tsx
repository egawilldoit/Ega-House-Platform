import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";

import { AppText, Button, Input, Screen } from "../components/ui";
import { EgaApiError, getApiClient, unwrapApiResult } from "../lib/api";
import { saveSession } from "../lib/session";
import { useTheme } from "../theme/tokens";

function signInMessage(error: unknown): string | null {
  if (!error) return null;
  if (error instanceof EgaApiError) {
    switch (error.code) {
      case "UNAUTHENTICATED":
        return "Email or password is incorrect.";
      case "VALIDATION":
        return error.message;
      case "NETWORK":
        return "You appear to be offline. Check your connection and retry.";
      case "TIMEOUT":
        return "The request timed out. Try again.";
      default:
        return error.message;
    }
  }
  return error instanceof Error ? error.message : "Sign in failed.";
}

export default function SignInScreen() {
  const { colors, spacing } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const login = useMutation({
    mutationFn: async () =>
      unwrapApiResult(await getApiClient().auth.login(email.trim(), password)),
    retry: 0,
    onSuccess: async (session) => {
      await saveSession({
        accessToken: session.session.accessToken,
        refreshToken: session.session.refreshToken,
      });
      setPassword("");
    },
  });

  const errorMessage = signInMessage(login.error);

  return (
    <Screen>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            gap: spacing.lg,
            paddingVertical: spacing.lg,
          }}
          keyboardShouldPersistTaps="handled"
        >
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
          onSubmitEditing={() => {
            if (email.trim() && password) login.mutate();
          }}
        />

        {errorMessage ? (
          <View
            style={{
              borderWidth: 1,
              borderColor: colors.danger,
              backgroundColor: colors.dangerSoft,
              borderRadius: 12,
              padding: spacing.md,
            }}
          >
            <AppText variant="meta" color={colors.danger}>
              {errorMessage}
            </AppText>
          </View>
        ) : null}

          <Button
            label={login.isPending ? "Signing in…" : "Sign in"}
            disabled={!email.trim() || password.length === 0 || login.isPending}
            onPress={() => login.mutate()}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
