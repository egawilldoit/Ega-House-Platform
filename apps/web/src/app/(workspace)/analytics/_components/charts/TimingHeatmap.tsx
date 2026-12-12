"use client";

import { Tooltip } from "@/components/ui/tooltip";
import { CHART_COLORS, CHART_LABEL_STYLE } from "./chart-colors";

export type TimingHeatmapCell = {
  /** 0 = Monday .. 6 = Sunday */
  dayOfWeek: number;
  /** 0..23 */
  hour: number;
  /** Minutes attributed to this hour-of-week slot. */
  value: number;
};

export const TIMING_DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/**
 * Deterministic fixed intensity thresholds (minutes). The scale never
 * rescales against the busiest cell, so a quiet week cannot look "peak".
 */
export function getTimingHeatmapLevel(valueMinutes: number): 0 | 1 | 2 | 3 | 4 {
  if (!(valueMinutes > 0)) return 0;
  if (valueMinutes <= 30) return 1;
  if (valueMinutes <= 90) return 2;
  if (valueMinutes <= 180) return 3;
  return 4;
}

const LEVEL_FILLS = [
  { fill: CHART_COLORS.track, fillOpacity: 1 },
  { fill: CHART_COLORS.primary, fillOpacity: 0.18 },
  { fill: CHART_COLORS.primary, fillOpacity: 0.38 },
  { fill: CHART_COLORS.primary, fillOpacity: 0.62 },
  { fill: CHART_COLORS.primary, fillOpacity: 0.9 },
] as const;

const WIDTH = 640;
const LABEL_COL = 36;
const TOP = 20;
const GAP = 2;
const CELL_W = (WIDTH - LABEL_COL - GAP * 23) / 24;
const CELL_H = 18;

function defaultFormat(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

export function TimingHeatmap({
  cells,
  unitLabel = "minutes",
  formatValue = defaultFormat,
  emptyLabel = "No timing data for this period.",
  ariaLabel = "Hour of day by day of week timing heatmap",
  onSelect,
}: {
  cells: readonly TimingHeatmapCell[];
  unitLabel?: string;
  formatValue?: (value: number) => string;
  emptyLabel?: string;
  ariaLabel?: string;
  onSelect?: (cell: TimingHeatmapCell) => void;
}) {
  const bySlot = new Map<string, TimingHeatmapCell>();
  for (const cell of cells) {
    if (cell.dayOfWeek < 0 || cell.dayOfWeek > 6 || cell.hour < 0 || cell.hour > 23) continue;
    bySlot.set(`${cell.dayOfWeek}:${cell.hour}`, cell);
  }

  const rowHeight = CELL_H + GAP;
  const height = TOP + TIMING_DAY_LABELS.length * rowHeight + 4;

  return (
    <div>
      {/* Decorative SVG only: drilldown controls are the overlay buttons
          below, never descendants of an atomic role="img". */}
      <div className="relative" role="group" aria-label={ariaLabel} style={{ height }}>
        <svg
          viewBox={`0 0 ${WIDTH} ${height}`}
          width="100%"
          height={height}
          aria-hidden="true"
          focusable="false"
          preserveAspectRatio="none"
          style={{ display: "block" }}
        >
          {TIMING_DAY_LABELS.map((dayLabel, dayOfWeek) => (
            <g key={dayLabel}>
              {Array.from({ length: 24 }, (_, hour) => {
                const cell = bySlot.get(`${dayOfWeek}:${hour}`) ?? { dayOfWeek, hour, value: 0 };
                const level = getTimingHeatmapLevel(cell.value);
                const style = LEVEL_FILLS[level];
                return (
                  <rect
                    key={hour}
                    x={LABEL_COL + hour * (CELL_W + GAP)}
                    y={TOP + dayOfWeek * rowHeight}
                    width={CELL_W}
                    height={CELL_H}
                    rx={4}
                    fill={style.fill}
                    fillOpacity={style.fillOpacity}
                    stroke={CHART_COLORS.grid}
                    strokeWidth={1}
                  />
                );
              })}
            </g>
          ))}
        </svg>
        {/* Day/hour labels are HTML, not SVG <text>: preserveAspectRatio="none"
            would warp glyphs whenever the container differs from 640px. */}
        {[0, 6, 12, 18, 23].map((hour) => (
          <span
            key={hour}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 text-[9px] text-[color:var(--ega-text-secondary)]"
            style={{
              left: `${((LABEL_COL + hour * (CELL_W + GAP)) / WIDTH) * 100}%`,
              fontFamily: CHART_LABEL_STYLE.fontFamily,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {String(hour).padStart(2, "0")}
          </span>
        ))}
        {TIMING_DAY_LABELS.map((dayLabel, dayOfWeek) => (
          <span
            key={dayLabel}
            aria-hidden="true"
            className="pointer-events-none absolute left-0 text-[9px] text-[color:var(--ega-text-secondary)]"
            style={{
              top: `${((TOP + dayOfWeek * rowHeight + CELL_H / 2) / height) * 100}%`,
              transform: "translateY(-50%)",
              fontFamily: CHART_LABEL_STYLE.fontFamily,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {dayLabel}
          </span>
        ))}
        {TIMING_DAY_LABELS.map((dayLabel, dayOfWeek) =>
          Array.from({ length: 24 }, (_, hour) => {
            const cell = bySlot.get(`${dayOfWeek}:${hour}`) ?? { dayOfWeek, hour, value: 0 };
            const label = `${dayLabel} ${String(hour).padStart(2, "0")}:00 — ${formatValue(cell.value)} ${unitLabel}`;
            return (
              <div
                key={`${dayOfWeek}:${hour}`}
                className="absolute"
                style={{
                  left: `${((LABEL_COL + hour * (CELL_W + GAP)) / WIDTH) * 100}%`,
                  top: `${((TOP + dayOfWeek * rowHeight) / height) * 100}%`,
                  width: `${(CELL_W / WIDTH) * 100}%`,
                  height: `${(CELL_H / height) * 100}%`,
                }}
              >
                <Tooltip content={label} delayMs={150} triggerClassName="block h-full w-full">
                  <button
                    type="button"
                    aria-label={label}
                    onClick={onSelect ? () => onSelect(cell) : undefined}
                    className={`h-full w-full rounded-[4px] bg-transparent focus:outline-none focus:ring-2 focus:ring-[var(--ega-accent)]${onSelect ? " cursor-pointer" : ""}`}
                  />
                </Tooltip>
              </div>
            );
          }),
        )}
      </div>
      {cells.length === 0 ? (
        <p className="mt-2 text-sm text-[color:var(--ega-text-secondary)]" role="note">
          {emptyLabel}
        </p>
      ) : null}
    </div>
  );
}
