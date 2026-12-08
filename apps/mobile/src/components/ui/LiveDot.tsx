import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, type StyleProp, type ViewStyle } from "react-native";

import { useAppTheme } from "../../theme/ThemeProvider";

/**
 * Quiet pulsing dot for a live focus session. Honors the platform's
 * reduce-motion setting by staying static.
 */
export function LiveDot({
  size = 7,
  color,
  style,
}: {
  size?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const [opacity] = useState(() => new Animated.Value(1));

  useEffect(() => {
    let cancelled = false;
    let animation: Animated.CompositeAnimation | null = null;

    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduceMotion) => {
        if (cancelled || reduceMotion) return;
        animation = Animated.loop(
          Animated.sequence([
            Animated.timing(opacity, { toValue: 0.25, duration: 550, useNativeDriver: true }),
            Animated.timing(opacity, { toValue: 1, duration: 550, useNativeDriver: true }),
          ]),
        );
        animation.start();
      });

    return () => {
      cancelled = true;
      animation?.stop();
      opacity.setValue(1);
    };
  }, [opacity]);

  return (
    <Animated.View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color ?? colors.accent,
          opacity,
        },
        style,
      ]}
    />
  );
}
