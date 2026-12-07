import { StyleSheet, TextInput, View, type TextInputProps } from "react-native";

import { MIN_TOUCH_TARGET, useTheme } from "../../theme/tokens";
import { AppText } from "./AppText";

export function Input({
  label,
  style,
  ...rest
}: TextInputProps & { label?: string }) {
  const { colors, radius, spacing } = useTheme();

  return (
    <View style={{ gap: spacing.xs }}>
      {label ? (
        <AppText variant="label" color={colors.muted}>
          {label}
        </AppText>
      ) : null}
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        {...rest}
        style={[
          styles.input,
          {
            minHeight: MIN_TOUCH_TARGET,
            borderColor: colors.borderStrong,
            borderRadius: radius.sm,
            color: colors.foreground,
            backgroundColor: colors.surface,
            paddingHorizontal: spacing.md,
          },
          style,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    fontSize: 16,
  },
});
