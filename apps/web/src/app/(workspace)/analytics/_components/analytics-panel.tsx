import type { ReactNode } from "react";

export const panelClass = "min-w-0 rounded-sm border border-[#E8E8EB] bg-white p-4";
export const metricClass = "font-mono text-3xl tracking-tight tabular-nums";
export const shortDate = (date: string) => new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", timeZone: "UTC",
}).format(new Date(date));
export const percent = (value: number | null) => value === null ? "—" : `${Math.round(value)}%`;

export function Metric({ label, value, children }: { label: string; value: ReactNode; children: ReactNode }) {
  return (
    <div className={panelClass}>
      <h2 className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#71717A]">{label}</h2>
      <div className={`mt-2 ${metricClass}`}>{value}</div>
      <div className="mt-2 space-y-2 text-xs text-[#71717A]">{children}</div>
    </div>
  );
}

export function DeltaPill({ tone, children }: { tone: "positive" | "negative" | "neutral"; children: ReactNode }) {
  const color = { positive: "text-[#047857] decoration-[#10B981]", negative: "text-[#9A3412] decoration-[#FF6A2B]", neutral: "text-[#52525B]" };
  return <span className={`inline-block rounded-sm border border-[#E8E8EB] bg-[#F6F6F4] px-2 py-1 font-mono tabular-nums ${color[tone]}`}>{children}</span>;
}

export function StatRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex justify-between gap-3 py-2.5 text-sm">
    <dt className="text-[#71717A]">{label}</dt>
    <dd className="min-w-0 break-words text-right font-mono tabular-nums">{children}</dd>
  </div>;
}
