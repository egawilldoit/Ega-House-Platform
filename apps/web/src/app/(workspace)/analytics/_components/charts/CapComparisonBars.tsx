"use client";

export type CapComparisonRow = {
  id: string;
  label: string;
  actual: number;
  cap: number | null;
};

function defaultFormat(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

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
  onSelect?: (row: CapComparisonRow) => void;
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
        const actualWidth = `${Math.min(100, (row.actual / maxValue) * 100)}%`;
        const capLeft = row.cap === null ? null : `${Math.min(100, (row.cap / maxValue) * 100)}%`;
        const content = (
          <>
            <span className="w-36 shrink-0 truncate text-sm text-[#27272A]">{row.label}</span>
            <span className="relative h-1.5 min-w-0 flex-1 rounded-full bg-[#E8E8EB]" aria-hidden="true">
              <span
                className="absolute inset-y-0 left-0 rounded-full"
                style={{ width: actualWidth, background: overCap ? "#FF6A2B" : "#2F4BFF" }}
              />
              {capLeft !== null ? (
                <span
                  className="absolute inset-y-[-3px] w-px bg-[#27272A]"
                  style={{ left: capLeft }}
                />
              ) : null}
            </span>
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
                style={{
                  color: overCap ? "#FF6A2B" : "#52525B",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {delta}
              </span>
            ) : null}
          </>
        );
        const rowLabel = `${row.label}: ${formatValue(row.actual)}${row.cap !== null ? ` of ${formatValue(row.cap)} cap` : ""}${delta ? `, ${delta}` : ""}`;
        return (
          <li key={row.id}>
            {onSelect ? (
              <button
                type="button"
                onClick={() => onSelect(row)}
                aria-label={rowLabel}
                className="flex w-full flex-wrap items-center gap-3 rounded-sm px-1 py-1 text-left focus:outline-none focus:ring-2 focus:ring-[#2F4BFF]"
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
