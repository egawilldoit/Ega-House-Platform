import type { Metadata } from "next";

import { WorkspacePageHeader } from "@/components/layout/workspace-page-header";
import { AnalyticsHeader } from "./_components/analytics-header";
import {
  normalizeAnalyticsRange,
  normalizeAnalyticsTab,
  normalizeMoneyMode,
  normalizeWorkActor,
} from "./_components/analytics-controls";
import { BarTrendChart } from "./_components/charts/BarTrendChart";
import { CapComparisonBars } from "./_components/charts/CapComparisonBars";
import { LineAreaChart } from "./_components/charts/LineAreaChart";
import { ProportionalStrip } from "./_components/charts/ProportionalStrip";
import { TimingHeatmap } from "./_components/charts/TimingHeatmap";

export const metadata: Metadata = {
  title: "Analytics",
  description: "Work and money charts.",
};

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string | string[];
    range?: string | string[];
    mode?: string | string[];
    actor?: string | string[];
  }>;
}) {
  const resolved = await searchParams;
  const tab = normalizeAnalyticsTab(resolved.tab);
  const mode = normalizeMoneyMode(resolved.mode);
  const range = normalizeAnalyticsRange(tab, mode, resolved.range);
  const actor = normalizeWorkActor(resolved.actor);

  return (
    <>
      <WorkspacePageHeader title="Analytics" description="Work and money charts." />
      <AnalyticsHeader tab={tab} range={range} mode={mode} actor={actor} />
      {tab === "work" ? (
        <section
          aria-label="Work analytics"
          data-range={range}
          data-actor={actor}
          className="mt-2 flex flex-col gap-6"
        >
          <p className="text-sm text-[#71717A]">
            No work analytics data is wired into this shell yet. Charts will populate this
            panel once the work report lands.
          </p>
          <BarTrendChart data={[]} ariaLabel="Focus hours by day" />
          <TimingHeatmap cells={[]} ariaLabel="Focus timing by hour and day" />
          <LineAreaChart data={[]} ariaLabel="Focus pace trend" />
        </section>
      ) : (
        <section
          aria-label="Money analytics"
          data-mode={mode}
          data-range={range}
          className="mt-2 flex flex-col gap-6"
        >
          <p className="text-sm text-[#71717A]">
            No money analytics data is wired into this shell yet. Charts will populate this
            panel once the money report lands.
          </p>
          <BarTrendChart data={[]} ariaLabel="Cashflow by period" />
          <LineAreaChart data={[]} ariaLabel="Cashflow pace trend" />
          <CapComparisonBars rows={[]} ariaLabel="Category spending versus budget caps" />
          <ProportionalStrip segments={[]} ariaLabel="Spending mix" />
        </section>
      )}
    </>
  );
}
