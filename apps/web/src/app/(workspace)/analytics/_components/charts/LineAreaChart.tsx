"use client";

import { useState } from "react";

import { Tooltip } from "@/components/ui/tooltip";
import { CHART_COLORS } from "./chart-colors";

export type LineAreaDatum = {
  id?: string;
  label: string;
  value: number;
};

const WIDTH = 640;
const HEIGHT = 220;
const PLOT_LEFT = 8;
const PLOT_RIGHT = 8;
const PLOT_TOP = 12;
const PLOT_BOTTOM = 28;

function defaultFormat(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

function toPath(values: readonly number[], safeMax: number): string {
  const plotWidth = WIDTH - PLOT_LEFT - PLOT_RIGHT;
  const plotHeight = HEIGHT - PLOT_TOP - PLOT_BOTTOM;
  return values
    .map((value, index) => {
      const x = values.length === 1 ? WIDTH / 2 : PLOT_LEFT + (index / (values.length - 1)) * plotWidth;
      const y = PLOT_TOP + plotHeight - (value / safeMax) * plotHeight;
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

export function LineAreaChart({
  data,
  comparison,
  color = CHART_COLORS.primary,
  comparisonColor = CHART_COLORS.positive,
  formatValue = defaultFormat,
  emptyLabel = "No data for this period.",
  ariaLabel = "Line area chart",
  onSelect,
}: {
  data: readonly LineAreaDatum[];
  comparison?: readonly number[];
  color?: string;
  comparisonColor?: string;
  formatValue?: (value: number) => string;
  emptyLabel?: string;
  ariaLabel?: string;
  onSelect?: (datum: LineAreaDatum, index: number) => void;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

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
  const maxValue = Math.max(0, ...data.map((d) => d.value), ...(comparison ? comparison : []));
  const safeMax = maxValue > 0 ? maxValue : 1;
  const values = data.map((d) => d.value);
  const primaryPath = toPath(values, safeMax);
  const comparisonValues = comparison ? comparison.slice(0, data.length) : [];
  const comparisonPath = comparisonValues.length > 0 ? toPath(comparisonValues, safeMax) : null;

  function point(index: number): { x: number; y: number } {
    const x = data.length === 1 ? WIDTH / 2 : PLOT_LEFT + (index / (data.length - 1)) * plotWidth;
    const y = PLOT_TOP + plotHeight - (data[index].value / safeMax) * plotHeight;
    return { x, y };
  }

  const hovered = hoverIndex !== null ? point(hoverIndex) : null;

  return (
    <div
      className="relative"
      role="group"
      aria-label={ariaLabel}
      style={{ height: HEIGHT }}
      onMouseLeave={() => setHoverIndex(null)}
    >
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        width="100%"
        height={HEIGHT}
        aria-hidden="true"
        focusable="false"
        preserveAspectRatio="none"
        style={{ display: "block" }}
      >
        {[0, 0.5, 1].map((ratio) => {
          const y = PLOT_TOP + plotHeight - ratio * plotHeight;
          return (
            <line key={ratio} x1={PLOT_LEFT} x2={WIDTH - PLOT_RIGHT} y1={y} y2={y} stroke={CHART_COLORS.grid} strokeWidth={1} />
          );
        })}
        {data.length > 1 ? (
          <path
            d={`${primaryPath} L${(WIDTH - PLOT_RIGHT).toFixed(2)},${(PLOT_TOP + plotHeight).toFixed(2)} L${PLOT_LEFT.toFixed(2)},${(PLOT_TOP + plotHeight).toFixed(2)} Z`}
            fill={color}
            fillOpacity={0.08}
            stroke="none"
          />
        ) : null}
        {comparisonPath ? (
          <path d={comparisonPath} fill="none" stroke={comparisonColor} strokeWidth={1.5} />
        ) : null}
        <path d={primaryPath} fill="none" stroke={color} strokeWidth={1.5} />
        {hovered ? (
          <line x1={hovered.x} x2={hovered.x} y1={PLOT_TOP} y2={PLOT_TOP + plotHeight} stroke={CHART_COLORS.primary} strokeWidth={1} />
        ) : null}
        {data.map((datum, index) => {
          const { x, y } = point(index);
          return (
            <circle
              key={datum.id ?? `${datum.label}-${index}`}
              cx={x}
              cy={y}
              r={hoverIndex === index ? 4.5 : 2.5}
              fill={color}
            />
          );
        })}
      </svg>
      {data.map((datum, index) => {
        const { x, y } = point(index);
        const label = `${datum.label}: ${formatValue(datum.value)}`;
        return (
          <div
            key={datum.id ?? `${datum.label}-${index}`}
            className="absolute"
            style={{
              left: `calc(${(x / WIDTH) * 100}% - 12px)`,
              top: `calc(${(y / HEIGHT) * 100}% - 12px)`,
              width: 24,
              height: 24,
            }}
          >
            <Tooltip content={label} delayMs={150} triggerClassName="block h-full w-full">
              <button
                type="button"
                aria-label={label}
                onClick={onSelect ? () => onSelect(datum, index) : undefined}
                onMouseEnter={() => setHoverIndex(index)}
                onFocus={() => setHoverIndex(index)}
                className={`h-full w-full rounded-full bg-transparent focus:outline-none focus:ring-2 focus:ring-[var(--ega-accent)]${onSelect ? " cursor-pointer" : ""}`}
              />
            </Tooltip>
          </div>
        );
      })}
    </div>
  );
}
