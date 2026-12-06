"use client";

export type CapComparisonRow = {
  id: string;
  label: string;
  actual: number;
  cap: number | null;
  detail?: string;
};

function defaultFormat(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

const TRACK_WIDTH = 320;
const TRACK_HEIGHT = 12;

export function CapComparisonBars({
  rows,
  formatValue = defaultFormat,
  emptyLabel = "No data for this period.",
  ariaLabel = "Actual versus cap comparison",
  onSelect,
}: {
  rows: readonly CapComparisonRow[];
  formatValue?: (value: number) => string;
  emptyLabel?: string;
  ariaLabel?: string;
  onSelect?: (row: CapComparisonRow, trigger: HTMLButtonElement) => void;
}) {
  if (rows.length === 0) {
    return (
      <div
        role="img"
        aria-label={`${ariaLabel}. ${emptyLabel}`}
        className="flex min-h-24 items-center justify-center rounded-sm border border-[#E8E8EB] px-4 text-center text-sm text-[#71717A]"
      >
        {emptyLabel}
      </div>
    );
  }

  const maxValue = Math.max(1, ...rows.flatMap((row) => [row.actual, row.cap ?? 0]));

  return (
    <ul className="flex flex-col gap-3" aria-label={ariaLabel}>
      {rows.map((row) => {
        const overCap = row.cap !== null && row.actual > row.cap;
        const delta =
          row.cap === null
            ? null
            : row.actual > row.cap
              ? `+${formatValue(row.actual - row.cap)} over`
              : row.actual < row.cap
                ? `${formatValue(row.cap - row.actual)} under`
                : "At cap";
        const actualWidth = (Math.min(row.actual, maxValue) / maxValue) * TRACK_WIDTH;
        const capX = row.cap === null ? null : (Math.min(row.cap, maxValue) / maxValue) * TRACK_WIDTH;
        const rowLabel = `${row.label}: ${formatValue(row.actual)}${row.cap !== null ? ` of ${formatValue(row.cap)} cap` : ""}${delta ? `, ${delta}` : ""}${row.detail ? `, ${row.detail}` : ""}`;
        const content = (
          <>
            <span className="w-32 max-w-full truncate text-sm text-[#27272A]">{row.label}</span>
            <svg
              viewBox={`0 0 ${TRACK_WIDTH} ${TRACK_HEIGHT}`}
              preserveAspectRatio="none"
              aria-hidden="true"
              focusable="false"
              className="h-3 min-w-0 flex-1"
              style={{ display: "block" }}
            >
              <rect x={0} y={3} width={TRACK_WIDTH} height={6} rx={3} fill="#E8E8EB" />
              <rect
                x={0}
                y={3}
                width={actualWidth}
                height={6}
                rx={3}
                fill={overCap ? "#FF6A2B" : "#2F4BFF"}
              />
              {capX !== null ? (
                <line x1={capX} x2={capX} y1={0} y2={TRACK_HEIGHT} stroke="#27272A" strokeWidth={1} />
              ) : null}
            </svg>
            <span
              className="shrink-0 text-right text-sm tabular-nums"
              style={{ fontVariantNumeric: "tabular-nums", fontFamily: "'Geist Mono', ui-monospace, monospace" }}
            >
              {formatValue(row.actual)}
              {row.cap !== null ? <span className="text-[#71717A]"> / {formatValue(row.cap)}</span> : null}
            </span>
            {delta ? (
              <span
                className="shrink-0 rounded-full border border-[#E8E8EB] px-1.5 py-0.5 text-[11px] tabular-nums"
                style={{ color: overCap ? "#FF6A2B" : "#52525B", fontVariantNumeric: "tabular-nums" }}
              >
                {delta}
              </span>
            ) : null}
            {row.detail && <span className="w-full font-mono text-xs tabular-nums text-[#71717A]">{row.detail}</span>}
          </>
        );
        return (
          <li key={row.id}>
            {onSelect ? (
              <button
                type="button"
                onClick={(event) => onSelect(row, event.currentTarget)}
                aria-label={rowLabel}
                className="flex min-h-11 w-full cursor-pointer flex-wrap items-center gap-3 rounded-sm px-1 py-1 text-left focus:outline-none focus:ring-2 focus:ring-[#2F4BFF]"
              >
                {content}
              </button>
            ) : (
              <span className="flex flex-wrap items-center gap-3 px-1 py-1" aria-label={rowLabel}>
                {content}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
