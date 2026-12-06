"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  DEFAULT_MONEY_CALENDAR_RANGE,
  DEFAULT_MONEY_MODE,
  DEFAULT_MONEY_PERIOD_RANGE,
  DEFAULT_WORK_RANGE,
  MONEY_CALENDAR_RANGES,
  MONEY_PERIOD_RANGES,
  WORK_RANGES,
  type AnalyticsRange,
  type AnalyticsTab,
  type MoneyMode,
  type WorkActor,
} from "./analytics-controls";

type AnalyticsHeaderProps = {
  tab: AnalyticsTab;
  range: AnalyticsRange;
  mode: MoneyMode;
  actor?: WorkActor;
};

/**
 * URL-backed analytics controls implementing the canonical contract:
 * - Work: `?tab=work&range=7d|30d|90d|ytd` (default 30d) plus
 *   `actor=owner|all` (default owner) via the My Focus / Include Agent
 *   toggle, rendered on the Work tab only.
 * - Money: `?tab=money&mode=periods|calendar` (default periods) with
 *   `range=3p|6p` in periods mode (default 6p) or `range=30d|90d|ytd`
 *   in calendar mode (default 30d).
 * Navigation runs in a transition so the previous panel stays on screen
 * (with pending feedback) instead of flashing.
 */
export function AnalyticsHeader({ tab, range, mode, actor = "owner" }: AnalyticsHeaderProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  function navigate(mutate: (params: URLSearchParams) => void) {
    const params = new URLSearchParams(searchParams.toString());
    mutate(params);
    startTransition(() => {
      router.push(`/analytics?${params.toString()}`, { scroll: false });
    });
  }

  function switchTab(nextTab: AnalyticsTab) {
    navigate((params) => {
      params.set("tab", nextTab);
      if (nextTab === "money") {
        params.set("mode", DEFAULT_MONEY_MODE);
        params.set("range", DEFAULT_MONEY_PERIOD_RANGE);
      } else {
        params.delete("mode");
        params.set("range", DEFAULT_WORK_RANGE);
      }
    });
  }

  function switchMode(nextMode: MoneyMode) {
    navigate((params) => {
      params.set("mode", nextMode);
      params.set(
        "range",
        nextMode === "calendar"
          ? DEFAULT_MONEY_CALENDAR_RANGE
          : DEFAULT_MONEY_PERIOD_RANGE,
      );
    });
  }

  function switchActor(nextActor: WorkActor) {
    navigate((params) => {
      params.set("tab", "work");
      params.set("actor", nextActor);
    });
  }

  function switchRange(nextRange: AnalyticsRange) {
    navigate((params) => {
      params.set("range", nextRange);
    });
  }

  const rangeOptions =
    tab === "money"
      ? mode === "calendar"
        ? MONEY_CALENDAR_RANGES
        : MONEY_PERIOD_RANGES
      : WORK_RANGES;

  return (
    <div
      aria-busy={isPending}
      className={cn("flex flex-col gap-3 transition-opacity", isPending && "opacity-60")}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={(value) => switchTab(value === "money" ? "money" : "work")}>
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
        <div className="flex flex-wrap items-center gap-2">
          {tab === "money" ? (
            <div className="flex items-center gap-2" role="group" aria-label="Money range mode">
              {(["periods", "calendar"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={mode === option}
                  onClick={() => switchMode(option)}
                  className={cn(
                    "min-h-8 rounded-sm border border-[var(--ega-border)] px-2.5 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F4BFF]",
                    mode === option && "border-[#2F4BFF] bg-[#2F4BFF] font-medium text-white",
                  )}
                >
                  {option}
                </button>
              ))}
            </div>
          ) : null}
          {tab === "work" ? (
            <div className="flex items-center gap-2" role="group" aria-label="Session actor">
              {(
                [
                  { value: "owner", label: "My Focus" },
                  { value: "all", label: "Include Agent" },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={actor === option.value}
                  onClick={() => switchActor(option.value)}
                  className={cn(
                    "min-h-8 rounded-sm border border-[var(--ega-border)] px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F4BFF]",
                    actor === option.value &&
                      "border-[#2F4BFF] bg-[#2F4BFF] font-medium text-white",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex items-center gap-2" role="group" aria-label="Time range">
            {rangeOptions.map((option) => {
              const active = option.value === range;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => switchRange(option.value)}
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
      </div>
      <span role="status" className="min-h-5 text-sm text-[#71717A]">
        {isPending ? "Updating analytics…" : ""}
      </span>
    </div>
  );
}
