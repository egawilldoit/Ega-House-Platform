"use client";

import { Tooltip } from "@/components/ui/tooltip";
import { CHART_COLORS, CHART_LABEL_STYLE } from "./chart-colors";

export type BarTrendDatum = {
  id?: string;
  label: string;
  value: number;
};

export const BAR_TREND_COLORS = {
  cobalt: CHART_COLORS.primary,
  tangerine: CHART_COLORS.warm,
  emerald: CHART_COLORS.positive,
  gridline: CHART_COLORS.grid,
} as const;

const WIDTH = 640;
const HEIGHT = 220;
const PLOT_LEFT = 8;
const PLOT_RIGHT = 8;
const PLOT_TOP = 12;
const PLOT_BOTTOM = 28;

function defaultFormat(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

export function BarTrendChart({
  data,
  color = BAR_TREND_COLORS.cobalt,
  referenceValue,
  referenceLabel,
  formatValue = defaultFormat,
  emptyLabel = "No data for this period.",
  ariaLabel = "Bar trend chart",
  onSelect,
}: {
  data: readonly BarTrendDatum[];
  color?: string;
  referenceValue?: number;
  referenceLabel?: string;
  formatValue?: (value: number) => string;
  emptyLabel?: string;
  ariaLabel?: string;
  onSelect?: (datum: BarTrendDatum, index: number, trigger: HTMLButtonElement) => void;
}) {
  if (data.length === 0) {
    return (
      <div
        role="img"
        aria-label={`${ariaLabel}. ${emptyLabel}`}
        className="flex items-center justify-center rounded-[var(--radius-md)] border border-dashed border-[var(--ega-border-strong)] px-4 text-center text-sm text-[color:var(--ega-text-secondary)]"
        style={{ height: HEIGHT }}
      >
        {emptyLabel}
      </div>
    );
  }

  const plotWidth = WIDTH - PLOT_LEFT - PLOT_RIGHT;
  const plotHeight = HEIGHT - PLOT_TOP - PLOT_BOTTOM;
  const maxValue = Math.max(
    0,
    ...data.map((d) => d.value),
    ...(referenceValue !== undefined ? [referenceValue] : []),
  );
  const safeMax = maxValue > 0 ? maxValue : 1;
  const slot = plotWidth / data.length;
  const barWidth = Math.max(1, slot * 0.7);
  const labelStride = Math.max(1, Math.ceil(data.length / 8));
  const gridValues = [0, 0.25, 0.5, 0.75, 1];
  const baseline = PLOT_TOP + plotHeight;
  const refY =
    referenceValue !== undefined
      ? PLOT_TOP + plotHeight - (referenceValue / safeMax) * plotHeight
      : null;
  const labelStyle = CHART_LABEL_STYLE;

  return (
    <div className="relative" role="group" aria-label={ariaLabel} style={{ height: HEIGHT }}>
      {/* Decorative SVG only: interactive drilldown controls are the overlay
          buttons below, never descendants of an atomic role="img". */}
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        width="100%"
        height={HEIGHT}
        aria-hidden="true"
        focusable="false"
        preserveAspectRatio="none"
        style={{ display: "block" }}
      >
        {gridValues.map((ratio) => {
          const y = PLOT_TOP + plotHeight - ratio * plotHeight;
          return (
            <line
              key={ratio}
              x1={PLOT_LEFT}
              x2={WIDTH - PLOT_RIGHT}
              y1={y}
              y2={y}
              stroke={BAR_TREND_COLORS.gridline}
              strokeWidth={1}
            />
          );
        })}
        {refY !== null && referenceValue !== undefined && referenceValue >= 0 ? (
          <line
            x1={PLOT_LEFT}
            x2={WIDTH - PLOT_RIGHT}
            y1={refY}
            y2={refY}
            stroke={CHART_COLORS.warm}
            strokeWidth={1}
            strokeDasharray="4 3"
          />
        ) : null}
        {data.map((datum, index) => {
          const barHeight = Math.max(0, (datum.value / safeMax) * plotHeight);
          const x = PLOT_LEFT + index * slot + (slot - barWidth) / 2;
          const y = baseline - barHeight;
          return (
            <rect
              key={datum.id ?? `${datum.label}-${index}`}
              x={x}
              y={y}
              width={barWidth}
              height={barHeight}
              fill={color}
              rx={1}
            />
          );
        })}
      </svg>
      {/* Axis labels are HTML, not SVG <text>: preserveAspectRatio="none"
          would warp glyphs whenever the container differs from 640px. */}
      {gridValues.map((ratio) => {
        const y = PLOT_TOP + plotHeight - ratio * plotHeight;
        return (
          <span
            key={ratio}
            aria-hidden="true"
            className="pointer-events-none absolute text-[9px] text-[color:var(--ega-text-secondary)]"
            style={{
              left: `${((PLOT_LEFT + 2) / WIDTH) * 100}%`,
              top: `${(y / HEIGHT) * 100}%`,
              transform: "translateY(-100%)",
              ...labelStyle,
            }}
          >
            {formatValue(safeMax * ratio)}
          </span>
        );
      })}
      {data.map((datum, index) => {
        if (index % labelStride !== 0) return null;
        const x = PLOT_LEFT + index * slot + slot / 2;
        return (
          <span
            key={datum.id ?? `${datum.label}-${index}`}
            aria-hidden="true"
            className="pointer-events-none absolute text-[9px] text-[color:var(--ega-text-secondary)]"
            style={{
              left: `${(x / WIDTH) * 100}%`,
              bottom: 6,
              transform: "translateX(-50%)",
              ...labelStyle,
            }}
          >
            {datum.label}
          </span>
        );
      })}
      {referenceValue !== undefined ? (
        <span className="sr-only">
          {referenceLabel ?? `Reference: ${formatValue(referenceValue)}`}
        </span>
      ) : null}
      {data.map((datum, index) => {
        const barHeight = Math.max(0, (datum.value / safeMax) * plotHeight);
        const x = PLOT_LEFT + index * slot + (slot - barWidth) / 2;
        const overlayHeight = Math.max(barHeight, 12);
        const overlayTop = baseline - overlayHeight;
        const label = `${datum.label}: ${formatValue(datum.value)}`;
        return (
          <div
            key={datum.id ?? `${datum.label}-${index}`}
            className="absolute"
            style={{
              left: `${(x / WIDTH) * 100}%`,
              top: `${(overlayTop / HEIGHT) * 100}%`,
              width: `${(barWidth / WIDTH) * 100}%`,
              height: `${(overlayHeight / HEIGHT) * 100}%`,
            }}
          >
            <Tooltip content={label} delayMs={150} triggerClassName="block h-full w-full">
              <button
                type="button"
                aria-label={label}
                onClick={onSelect ? (event) => onSelect(datum, index, event.currentTarget) : undefined}
                className={`h-full w-full rounded-[1px] bg-transparent focus:outline-none focus:ring-2 focus:ring-[var(--ega-accent)]${onSelect ? " cursor-pointer" : ""}`}
              />
            </Tooltip>
          </div>
        );
      })}
    </div>
  );
}
