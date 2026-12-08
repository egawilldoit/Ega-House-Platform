import { StyleSheet, View } from "react-native";

import { useTheme } from "../../theme/tokens";
import { AppText } from "./AppText";
import { Press } from "./Press";

export type SegmentedOption<T extends string> = { value: T; label: string };

/** Editorial pill segmented control: inverse-fill active option. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { colors, radius } = useTheme();

  return (
    <View
      style={[
        styles.track,
        {
          backgroundColor: colors.subtle,
          borderColor: colors.border,
          borderRadius: radius.pill,
        },
      ]}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Press
            key={option.value}
            haptic="selection"
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={[
              styles.option,
              {
                backgroundColor: active ? colors.foreground : "transparent",
                borderRadius: radius.pill,
              },
            ]}
          >
            <AppText
              variant="metaLarge"
              color={active ? colors.onForeground : colors.muted}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              {option.label}
            </AppText>
          </Press>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "stretch",
    borderWidth: 1,
    padding: 3,
    gap: 3,
  },
  option: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
});
