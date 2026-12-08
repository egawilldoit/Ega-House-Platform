import { useColorScheme, type TextStyle } from "react-native";

/**
 * Paper & Ink semantic tokens for mobile, adapted from the web token set.
 * One semantic authority: components read these names, never raw hex values.
 * Every token has full Light and Dark parity.
 */
export type ThemeColors = {
  /** Screen canvas. */
  canvas: string;
  /** Hero cards, modal sheets, Mini-Timer Bar, tab bar. */
  surface: string;
  /** Segmented track, text inputs, secondary button fill. */
  subtle: string;
  /** Subtle row press highlight. */
  pressed: string;
  /** Floating surfaces such as the undo banner. */
  elevated: string;
  /** Primary text and the inverse pill button. */
  foreground: string;
  /** Text/icons inside inverse `foreground` pills. */
  onForeground: string;
  /** Secondary metadata, dates, subtitles. */
  muted: string;
  /** Dotted leaders, low-priority dot, section counts. */
  faint: string;
  /** 1px hairlines on rows, cards and segmented tracks. */
  border: string;
  /** Focused input borders and ghost button borders. */
  borderStrong: string;
  /** Active focus pulse, FAB, active tab, active timer. */
  accent: string;
  /** Text/icons inside accent fills. */
  onAccent: string;
  /** Subtle accent badge tint. */
  accentSoft: string;
  /** Urgent priority dot and overdue section header. */
  urgent: string;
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
  canvas: "#FFFFFF",
  surface: "#FFFFFF",
  subtle: "#F6F6F4",
  pressed: "#EBEBE6",
  elevated: "#FFFFFF",
  foreground: "#0B0B0C",
  onForeground: "#FFFFFF",
  muted: "#6A6E76",
  faint: "#9EA1A8",
  border: "#E8E8EB",
  borderStrong: "#D4D4D8",
  accent: "#2F4BFF",
  onAccent: "#FFFFFF",
  accentSoft: "#EEF1FF",
  urgent: "#FF6A2B",
  success: "#15803D",
  warning: "#B45309",
  danger: "#B91C1C",
  info: "#1D4ED8",
  successSoft: "#F0FDF4",
  warningSoft: "#FFFBEB",
  dangerSoft: "#FEE2E2",
  infoSoft: "#EFF6FF",
  disabled: "#C4C4C4",
  overlay: "rgba(23, 23, 23, 0.42)",
};

export const darkColors: ThemeColors = {
  canvas: "#0B0B0C",
  surface: "#111113",
  subtle: "#18181B",
  pressed: "#222226",
  elevated: "#1C1C20",
  foreground: "#FAFAFA",
  onForeground: "#0B0B0C",
  muted: "#A1A5AE",
  faint: "#6A6E76",
  border: "#26262A",
  borderStrong: "#38383F",
  accent: "#5B73FF",
  onAccent: "#FFFFFF",
  accentSoft: "#171F45",
  urgent: "#FF7A42",
  success: "#4ADE80",
  warning: "#F59E0B",
  danger: "#F87171",
  info: "#93C5FD",
  successSoft: "#10281A",
  warningSoft: "#2C2110",
  dangerSoft: "#2A1517",
  infoSoft: "#17243A",
  disabled: "#4A4E57",
  overlay: "rgba(0, 0, 0, 0.66)",
};

/** 4px base spacing scale. */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 40,
  huge: 48,
  giant: 56,
} as const;

export const radius = {
  xs: 8,
  sm: 10,
  md: 14,
  lg: 20,
  xl: 22,
  pill: 999,
} as const;

export type TypographyVariant =
  | "micro"
  | "meta"
  | "metaLarge"
  | "body"
  | "bodyLarge"
  | "title"
  | "page"
  | "section"
  | "hero";

export const typography: Record<TypographyVariant, TextStyle> = {
  hero: {
    fontSize: 52,
    lineHeight: 56,
    fontWeight: "600",
    letterSpacing: -1.8,
    fontVariant: ["tabular-nums"],
  },
  page: { fontSize: 28, lineHeight: 32, fontWeight: "600", letterSpacing: -0.9 },
  section: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "600",
    letterSpacing: 0.7,
    textTransform: "uppercase",
  },
  title: { fontSize: 18, lineHeight: 24, fontWeight: "600", letterSpacing: -0.3 },
  bodyLarge: { fontSize: 15.5, lineHeight: 21, fontWeight: "500" },
  body: { fontSize: 14.5, lineHeight: 20, fontWeight: "400" },
  meta: { fontSize: 12.5, lineHeight: 17, fontVariant: ["tabular-nums"] },
  metaLarge: { fontSize: 13, lineHeight: 18, fontVariant: ["tabular-nums"] },
  micro: { fontSize: 11, lineHeight: 14, fontWeight: "500", fontVariant: ["tabular-nums"] },
};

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
