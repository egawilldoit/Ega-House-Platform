import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createAuthenticatedActor } from "@ega/application";
import { loadMoneyAnalyticsReport } from "@ega/application/analytics/money-report";
import { MONEY_DEFAULT_TIMEZONE } from "@ega/domain/money";
import { SupabaseMoneyAnalyticsRepository } from "@ega/data-access/analytics/money-adapter";
import { MoneyAnalyticsView } from "./_components/money-analytics-view";
import { loadWorkAnalyticsReport } from "@ega/application/analytics/work-report";
import { SupabaseTimeContextRepository } from "@ega/data-access";
import { SupabaseWorkAnalyticsRepository } from "@ega/data-access/analytics/work-adapter";
import { getCurrentUser } from "@/lib/services/auth-service";
import { getWebTimeContext } from "@/lib/services/time-context-service";
import { getWebUserPreferencesState } from "@/lib/services/user-preferences-service";
import { createClient } from "@/lib/supabase/server";
import { WorkAnalyticsView } from "./_components/work-analytics-view";
import { normalizeWorkRange } from "./_components/analytics-controls";

import { WorkspacePageHeader } from "@/components/layout/workspace-page-header";
import { AnalyticsHeader } from "./_components/analytics-header";
import {
  normalizeAnalyticsRange,
  normalizeAnalyticsTab,
  normalizeMoneyMode,
  normalizeMoneyRange,
  normalizeWorkActor,
} from "./_components/analytics-controls";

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
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/analytics");
  const resolved = await searchParams;
  const tab = normalizeAnalyticsTab(resolved.tab);
  const mode = normalizeMoneyMode(resolved.mode);
  const range = normalizeAnalyticsRange(tab, mode, resolved.range);
  const actor = normalizeWorkActor(resolved.actor);

  let report: Awaited<ReturnType<typeof loadWorkAnalyticsReport>> | null = null;
  let moneyReport: Awaited<ReturnType<typeof loadMoneyAnalyticsReport>> | null = null;
  if (tab === "work") {
    try {
      const [client, preferences, time] = await Promise.all([createClient(), getWebUserPreferencesState(), getWebTimeContext()]);
      report = await loadWorkAnalyticsReport(new SupabaseWorkAnalyticsRepository(client), new SupabaseTimeContextRepository(client), createAuthenticatedActor(user.id), { range: normalizeWorkRange(resolved.range), actor, timezone: time.timezone, personalOperations: preferences.preferences.personalOperations });
    } catch {
      report = null;
    }
  } else {
    try {
      const [client, time] = await Promise.all([createClient(), getWebTimeContext()]);
      moneyReport = await loadMoneyAnalyticsReport(
        new SupabaseMoneyAnalyticsRepository(client),
        new SupabaseTimeContextRepository(client),
        createAuthenticatedActor(user.id),
        {
          mode,
          range: normalizeMoneyRange(mode, resolved.range),
          timezone: time.fallback === "missing_timezone" ? MONEY_DEFAULT_TIMEZONE : time.timezone,
        },
      );
    } catch {
      moneyReport = null;
    }
  }

  return (
    <>
      <WorkspacePageHeader title="Analytics" description="Work and money charts." />
      <AnalyticsHeader tab={tab} range={range} mode={mode} actor={actor} />
      {tab === "work" ? (
        report?.ok ? <WorkAnalyticsView report={report.data} /> : <section role="alert" className="mt-4 rounded-[var(--radius-lg)] border border-[var(--status-overdue-border)] bg-[var(--status-overdue-bg)] p-4 text-sm text-[color:var(--status-overdue)]">Unable to load work analytics right now.</section>
      ) : (
        moneyReport?.ok ? <MoneyAnalyticsView report={moneyReport.data} /> : (
          <section role="alert" className="mt-4 rounded-[var(--radius-lg)] border border-[var(--status-overdue-border)] bg-[var(--status-overdue-bg)] p-4 text-sm text-[color:var(--status-overdue)]">
            Unable to load money analytics right now.
          </section>
        )
      )}
    </>
  );
}
