import { StyleSheet, View } from "react-native";

import { useTheme } from "../../theme/tokens";

/** Centered drag-handle pill that anchors every bottom sheet. */
export function SheetHandle() {
  const { colors } = useTheme();

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[styles.handle, { backgroundColor: colors.borderStrong }]}
    />
  );
}

const styles = StyleSheet.create({
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginTop: 10,
    marginBottom: 4,
  },
});
