"use client";

import { useId } from "react";

import { Tooltip } from "@/components/ui/tooltip";
import { CHART_LABEL_STYLE, CHART_SERIES } from "./chart-colors";

export type ProportionalSegment = {
  id: string;
  label: string;
  value: number;
  color?: string;
};

const DEFAULT_PALETTE = CHART_SERIES;
const STRIP_WIDTH = 640;
const STRIP_HEIGHT = 12;
const SEGMENT_GAP = 2;

function defaultFormat(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

export function ProportionalStrip({
  segments,
  formatValue = defaultFormat,
  emptyLabel = "No data for this period.",
  ariaLabel = "Proportional breakdown",
  onSelect,
}: {
  segments: readonly ProportionalSegment[];
  formatValue?: (value: number) => string;
  emptyLabel?: string;
  ariaLabel?: string;
  onSelect?: (segment: ProportionalSegment) => void;
}) {
  const clipId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0);

  if (segments.length === 0 || total <= 0) {
    return (
      <div
        role="img"
        aria-label={`${ariaLabel}. ${emptyLabel}`}
        className="flex min-h-16 items-center justify-center rounded-[var(--radius-md)] border border-dashed border-[var(--ega-border-strong)] px-4 text-center text-sm text-[color:var(--ega-text-secondary)]"
      >
        {emptyLabel}
      </div>
    );
  }

  const gapTotal = SEGMENT_GAP * Math.max(0, segments.length - 1);
  let cursor = 0;
  const laidOut = segments.map((segment, index) => {
    const width = (Math.max(0, segment.value) / total) * (STRIP_WIDTH - gapTotal);
    const x = cursor;
    cursor += width + SEGMENT_GAP;
    return {
      segment,
      index,
      x,
      width,
      color: segment.color ?? DEFAULT_PALETTE[index % DEFAULT_PALETTE.length],
      percent: (Math.max(0, segment.value) / total) * 100,
    };
  });

  return (
    <div aria-label={ariaLabel}>
      <div className="relative h-3 w-full" role="group" aria-label={ariaLabel}>
        <svg
          viewBox={`0 0 ${STRIP_WIDTH} ${STRIP_HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
          className="absolute inset-0 h-full w-full"
          style={{ display: "block" }}
        >
          <clipPath id={clipId}>
            <rect x={0} y={0} width={STRIP_WIDTH} height={STRIP_HEIGHT} rx={STRIP_HEIGHT / 2} />
          </clipPath>
          <g clipPath={`url(#${clipId})`}>
            {laidOut.map(({ segment, x, width, color }) => (
              <rect key={segment.id} x={x} y={0} width={width} height={STRIP_HEIGHT} fill={color} />
            ))}
          </g>
        </svg>
        {laidOut.map(({ segment, x, width, percent }) => {
          const label = `${segment.label}: ${percent.toFixed(1)}% (${formatValue(segment.value)})`;
          return (
            <div
              key={segment.id}
              className="absolute top-0 h-full"
              style={{ left: `${(x / STRIP_WIDTH) * 100}%`, width: `${(width / STRIP_WIDTH) * 100}%` }}
            >
              <Tooltip content={label} delayMs={150} triggerClassName="block h-full w-full">
                <button
                  type="button"
                  aria-label={label}
                  onClick={onSelect ? () => onSelect(segment) : undefined}
                  className={`h-full w-full min-w-[2px] bg-transparent focus:outline-none focus:ring-2 focus:ring-[var(--ega-accent)]${onSelect ? " cursor-pointer" : ""}`}
                />
              </Tooltip>
            </div>
          );
        })}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        {laidOut.map(({ segment, color, percent }) => (
          <li key={segment.id} className="flex items-center gap-1.5 text-sm text-[color:var(--ega-text)]">
            <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden="true" />
            <span>{segment.label}</span>
            <span
              className="text-[color:var(--ega-text-secondary)] tabular-nums"
              style={{ fontVariantNumeric: "tabular-nums", fontFamily: CHART_LABEL_STYLE.fontFamily }}
            >
              {percent.toFixed(1)}% · {formatValue(segment.value)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
