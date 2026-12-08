import { Search, X } from "lucide-react-native";
import { StyleSheet, TextInput, View } from "react-native";

import { useTheme } from "../../theme/tokens";
import { Press } from "./Press";

/** Pill search input with a leading glyph and a trailing clear affordance. */
export function SearchBar({
  value,
  onChangeText,
  placeholder = "Search",
}: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
}) {
  const { colors, radius, spacing } = useTheme();

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.subtle,
          borderColor: colors.border,
          borderRadius: radius.pill,
          paddingLeft: spacing.md,
        },
      ]}
    >
      <Search color={colors.muted} size={16} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={[styles.input, { color: colors.foreground, paddingHorizontal: spacing.sm }]}
      />
      {value ? (
        <Press
          haptic="selection"
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          hitSlop={2}
          onPress={() => onChangeText("")}
          style={styles.clear}
        >
          <X color={colors.muted} size={16} />
        </Press>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
  },
  input: { flex: 1, height: "100%", fontSize: 15 },
  clear: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
