import type { ReactNode } from "react";

export const panelClass = "min-w-0 rounded-[var(--radius-lg)] border border-[var(--ega-border)] bg-[var(--ega-surface)] p-4";
export const metricClass = "font-mono text-3xl tracking-tight tabular-nums";
export const shortDate = (date: string) => new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", timeZone: "UTC",
}).format(new Date(date));
export const percent = (value: number | null) => value === null ? "—" : `${Math.round(value)}%`;

export function Metric({ label, value, children }: { label: string; value: ReactNode; children: ReactNode }) {
  return (
    <div className={panelClass}>
      <h2 className="font-mono text-[11px] uppercase tracking-[0.08em] text-[color:var(--ega-text-secondary)]">{label}</h2>
      <div className={`mt-2 ${metricClass}`}>{value}</div>
      <div className="mt-2 space-y-2 text-xs text-[color:var(--ega-text-secondary)]">{children}</div>
    </div>
  );
}

export function DeltaPill({ tone, children }: { tone: "positive" | "negative" | "neutral"; children: ReactNode }) {
  const color = { positive: "text-[color:var(--status-healthy)]", negative: "text-[color:var(--status-risk)]", neutral: "text-[color:var(--ega-text-secondary)]" };
  return <span className={`inline-block rounded-full border border-[var(--ega-border)] bg-[var(--ega-surface-subtle)] px-2.5 py-0.5 text-xs font-mono tabular-nums ${color[tone]}`}>{children}</span>;
}

export function StatRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex justify-between gap-3 py-2.5 text-sm">
    <dt className="text-[color:var(--ega-text-secondary)]">{label}</dt>
    <dd className="min-w-0 break-words text-right font-mono tabular-nums">{children}</dd>
  </div>;
}
