import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { useTheme } from "../../theme/tokens";

/**
 * Quiet editorial placeholder for a cold list load. Pulses between two low
 * opacities and stays static when the platform asks for reduced motion.
 */
export function SkeletonRow({ style }: { style?: StyleProp<ViewStyle> }) {
  const { colors, spacing, radius } = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.55));

  useEffect(() => {
    let cancelled = false;
    let animation: Animated.CompositeAnimation | null = null;

    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduceMotion) => {
        if (cancelled || reduceMotion) return;
        animation = Animated.loop(
          Animated.sequence([
            Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
            Animated.timing(opacity, { toValue: 0.55, duration: 700, useNativeDriver: true }),
          ]),
        );
        animation.start();
      });

    return () => {
      cancelled = true;
      animation?.stop();
      opacity.setValue(0.55);
    };
  }, [opacity]);

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.row,
        { borderBottomColor: colors.border, gap: spacing.sm, opacity },
        style,
      ]}
    >
      <Animated.View
        style={[styles.title, { backgroundColor: colors.subtle, borderRadius: radius.xs }]}
      />
      <Animated.View
        style={[styles.meta, { backgroundColor: colors.subtle, borderRadius: radius.xs }]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 64,
    justifyContent: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
  },
  title: { height: 14, width: "62%" },
  meta: { height: 10, width: "34%" },
});
