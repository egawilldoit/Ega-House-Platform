"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  MONEY_RANGES,
  WORK_RANGES,
  type AnalyticsRange,
  type AnalyticsTab,
} from "./analytics-controls";

type AnalyticsHeaderProps = {
  tab: AnalyticsTab;
  range: AnalyticsRange;
};

/**
 * URL-backed analytics controls. Tab and range live in the query string so
 * views are shareable; navigation runs in a transition so the previous
 * panel stays on screen (with pending feedback) instead of flashing.
 */
export function AnalyticsHeader({ tab, range }: AnalyticsHeaderProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  function navigate(nextTab: AnalyticsTab, nextRange: AnalyticsRange) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", nextTab);
    params.set("range", nextRange);
    startTransition(() => {
      router.push(`/analytics?${params.toString()}`, { scroll: false });
    });
  }

  const rangeOptions = tab === "money" ? MONEY_RANGES : WORK_RANGES;

  return (
    <div
      aria-busy={isPending}
      className={cn("flex flex-col gap-3 transition-opacity", isPending && "opacity-60")}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onValueChange={(value) => {
            const nextTab = value === "money" ? "money" : "work";
            // Switching domains falls back to that domain's default window
            // unless the carried range is valid for it (periods is money-only).
            const carryRange =
              nextTab === "work" && range === "periods" ? "30D" : range;
            navigate(nextTab, carryRange as AnalyticsRange);
          }}
        >
          <TabsList
            role="tablist"
            aria-label="Analytics domain"
            className="grid w-full grid-cols-2 sm:w-auto"
          >
            <TabsTrigger
              value="work"
              role="tab"
              aria-selected={tab === "work"}
              className="min-h-9 px-4"
            >
              Work
            </TabsTrigger>
            <TabsTrigger
              value="money"
              role="tab"
              aria-selected={tab === "money"}
              className="min-h-9 px-4"
            >
              Money
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-2" role="group" aria-label="Time range">
          {rangeOptions.map((option) => {
            const active = option.value === range;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => navigate(tab, option.value)}
                className={cn(
                  "min-h-8 rounded-sm border border-[var(--ega-border)] px-2.5 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F4BFF]",
                  active && "border-[#2F4BFF] bg-[#2F4BFF] font-medium text-white",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
      <span role="status" className="min-h-5 text-sm text-[#71717A]">
        {isPending ? "Updating analytics…" : ""}
      </span>
    </div>
  );
}
