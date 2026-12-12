/**
 * Chart colours resolve through the workspace tokens so every series follows
 * the Light/Dark palette. Values are CSS `var()` references: SVG presentation
 * attributes (`fill`, `stroke`) and inline styles accept them directly.
 */
export const CHART_COLORS = {
  primary: "var(--ega-accent)",
  warm: "var(--ega-accent-warm)",
  positive: "var(--ega-data-green)",
  neutral: "var(--ega-text-tertiary)",
  muted: "var(--ega-text-faint)",
  ink: "var(--ega-text)",
  grid: "var(--ega-divider)",
  track: "var(--ega-surface-muted)",
} as const;

/** Ordered fallback palette for categorical strips. */
export const CHART_SERIES = [
  CHART_COLORS.primary,
  CHART_COLORS.warm,
  CHART_COLORS.positive,
  CHART_COLORS.neutral,
  CHART_COLORS.muted,
  CHART_COLORS.ink,
] as const;

export const CHART_LABEL_STYLE = {
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
} as const;
