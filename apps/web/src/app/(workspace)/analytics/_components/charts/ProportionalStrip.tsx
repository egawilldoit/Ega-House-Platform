"use client";

export type ProportionalSegment = {
  id: string;
  label: string;
  value: number;
  color?: string;
};

const DEFAULT_PALETTE = ["#2F4BFF", "#FF6A2B", "#10B981", "#71717A", "#A1A1AA", "#52525B"] as const;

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
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0);

  if (segments.length === 0 || total <= 0) {
    return (
      <div
        role="img"
        aria-label={`${ariaLabel}. ${emptyLabel}`}
        className="flex min-h-16 items-center justify-center rounded-sm border border-[#E8E8EB] px-4 text-center text-sm text-[#71717A]"
      >
        {emptyLabel}
      </div>
    );
  }

  return (
    <div aria-label={ariaLabel}>
      <div className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full" role="img" aria-label={ariaLabel}>
        {segments.map((segment, index) => {
          const color = segment.color ?? DEFAULT_PALETTE[index % DEFAULT_PALETTE.length];
          const percent = (Math.max(0, segment.value) / total) * 100;
          const label = `${segment.label}: ${percent.toFixed(1)}% (${formatValue(segment.value)})`;
          const style = { width: `${percent}%`, background: color } as const;
          return onSelect ? (
            <button
              key={segment.id}
              type="button"
              style={style}
              aria-label={label}
              title={label}
              onClick={() => onSelect(segment)}
              className="h-full min-w-[2px] focus:outline-none focus:ring-2 focus:ring-[#2F4BFF]"
            />
          ) : (
            <span
              key={segment.id}
              style={style}
              aria-label={label}
              title={label}
              className="h-full min-w-[2px]"
            />
          );
        })}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        {segments.map((segment, index) => {
          const color = segment.color ?? DEFAULT_PALETTE[index % DEFAULT_PALETTE.length];
          const percent = (Math.max(0, segment.value) / total) * 100;
          return (
            <li key={segment.id} className="flex items-center gap-1.5 text-sm text-[#27272A]">
              <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden="true" />
              <span>{segment.label}</span>
              <span
                className="text-[#71717A] tabular-nums"
                style={{ fontVariantNumeric: "tabular-nums", fontFamily: "'Geist Mono', ui-monospace, monospace" }}
              >
                {percent.toFixed(1)}% · {formatValue(segment.value)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
