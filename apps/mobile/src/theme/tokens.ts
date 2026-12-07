import { useColorScheme } from "react-native";

/**
 * Paper & Ink semantic tokens for mobile, mapped from
 * apps/web/src/styles/tokens.css. One semantic authority: components read
 * these names, never raw hex values.
 */
export type ThemeColors = {
  canvas: string;
  surface: string;
  subtle: string;
  elevated: string;
  foreground: string;
  muted: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  successSoft: string;
  warningSoft: string;
  dangerSoft: string;
  infoSoft: string;
  disabled: string;
  overlay: string;
};

export const lightColors: ThemeColors = {
  canvas: "#ffffff",
  surface: "#ffffff",
  subtle: "#f6f6f4",
  elevated: "#ffffff",
  foreground: "#0b0b0c",
  muted: "#5c6068",
  border: "#e8e8eb",
  borderStrong: "#d4d4d8",
  accent: "#2f4bff",
  accentSoft: "#eef1ff",
  onAccent: "#ffffff",
  success: "#15803d",
  warning: "#b45309",
  danger: "#b91c1c",
  info: "#1d4ed8",
  successSoft: "#f0fdf4",
  warningSoft: "#fffbeb",
  dangerSoft: "#fef2f2",
  infoSoft: "#eff6ff",
  disabled: "#c4c4c4",
  overlay: "rgba(23, 23, 23, 0.42)",
};

export const darkColors: ThemeColors = {
  canvas: "#0b0b0c",
  surface: "#111113",
  subtle: "#18181b",
  elevated: "#1c1c20",
  foreground: "#fafafa",
  muted: "#b4b8c1",
  border: "#26262a",
  borderStrong: "#38383f",
  accent: "#5c73ff",
  accentSoft: "rgba(92, 115, 255, 0.16)",
  onAccent: "#0b0b0c",
  success: "#4ade80",
  warning: "#fbbf24",
  danger: "#f87171",
  info: "#93c5fd",
  successSoft: "#10281a",
  warningSoft: "#2c2110",
  dangerSoft: "#2d1417",
  infoSoft: "#17243a",
  disabled: "#4a4e57",
  overlay: "rgba(0, 0, 0, 0.66)",
};

/** 4px base spacing, matching the web token scale. */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 40,
  giant: 48,
} as const;

export const radius = {
  xs: 8,
  sm: 12,
  md: 14,
  lg: 20,
  xl: 22,
  pill: 999,
} as const;

export const typography = {
  micro: { fontSize: 11, lineHeight: 15 },
  meta: { fontSize: 12, lineHeight: 17 },
  metaLarge: { fontSize: 13, lineHeight: 18 },
  body: { fontSize: 14, lineHeight: 21 },
  bodyLarge: { fontSize: 15, lineHeight: 22 },
  title: { fontSize: 20, lineHeight: 27 },
  page: { fontSize: 28, lineHeight: 34 },
} as const;

/** Minimum accessible touch target on both platforms. */
export const MIN_TOUCH_TARGET = 48;

export type Theme = {
  scheme: "light" | "dark";
  colors: ThemeColors;
  spacing: typeof spacing;
  radius: typeof radius;
  typography: typeof typography;
};

export function useTheme(): Theme {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  return {
    scheme,
    colors: scheme === "dark" ? darkColors : lightColors,
    spacing,
    radius,
    typography,
  };
}
