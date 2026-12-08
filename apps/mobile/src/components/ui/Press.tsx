import type { ReactNode } from "react";
import { useState } from "react";
import {
  Animated,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

export type PressHaptic = "none" | "selection" | "light" | "medium";

async function fireHaptic(haptic: PressHaptic): Promise<void> {
  if (haptic === "none") return;
  try {
    const Haptics = await import("expo-haptics");
    if (haptic === "selection") await Haptics.selectionAsync();
    else if (haptic === "light") await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    else await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } catch {
    // Web, tests, and devices without a haptics engine are a safe no-op.
  }
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function Press({
  children,
  haptic = "selection",
  scaleTo = 0.97,
  disabled,
  style,
  onPressIn,
  onPressOut,
  ...rest
}: Omit<PressableProps, "style" | "children"> & {
  children?: ReactNode;
  haptic?: PressHaptic;
  scaleTo?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const [scale] = useState(() => new Animated.Value(1));

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={(event) => {
        void fireHaptic(haptic);
        Animated.spring(scale, {
          toValue: scaleTo,
          tension: 320,
          friction: 20,
          useNativeDriver: true,
        }).start();
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        Animated.spring(scale, {
          toValue: 1,
          tension: 240,
          friction: 16,
          useNativeDriver: true,
        }).start();
        onPressOut?.(event);
      }}
      style={[style, { opacity: disabled ? 0.5 : 1, transform: [{ scale }] }]}
    >
      {children}
    </AnimatedPressable>
  );
}
