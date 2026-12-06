"use server";

import { createAuthenticatedActor } from "@ega/application";
import { resolveEffectiveTimezone } from "@ega/application/shared/time-context";
import { resolveWorkWindow, workWindowQuery } from "@ega/application/analytics/work-report";
import type { WorkDrilldownQuery, WorkDrilldownSlice } from "@ega/application/analytics/ports";
import { SupabaseTimeContextRepository } from "@ega/data-access";
import { SupabaseWorkAnalyticsRepository } from "@ega/data-access/analytics/work-adapter";
import { getCurrentUser } from "@/lib/services/auth-service";
import { createClient } from "@/lib/supabase/server";
import { moneyDrilldownLimit, resolveMoneyWindow } from "@ega/application/analytics/money-report";
import type { MoneyDrilldownQuery, MoneyDrilldownSlice, MoneyMode, MoneyRange } from "@ega/application/analytics/ports";
import { SupabaseMoneyAnalyticsRepository } from "@ega/data-access/analytics/money-adapter";
import { MONEY_DEFAULT_TIMEZONE } from "@ega/domain/money";
import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const schema = z.object({
  range: z.enum(["7d", "30d", "90d", "ytd"]),
  actor: z.enum(["owner", "all"]),
  drilldown: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("day"), localDate: date }),
    z.object({ kind: z.literal("week"), weekStart: date }),
    z.object({ kind: z.literal("heatmapCell"), dayOfWeek: z.number().int().min(0).max(6), hour: z.number().int().min(0).max(23) }),
    z.object({ kind: z.enum(["project", "goal", "area"]), id: z.string().trim().min(1).max(200) }),
  ]),
  limit: z.number().int().finite().optional(),
});

export async function fetchWorkDrilldownAction(input: { range: "7d" | "30d" | "90d" | "ytd"; actor: "owner" | "all"; drilldown: WorkDrilldownQuery; limit?: number }): Promise<{ ok: true; slice: WorkDrilldownSlice } | { ok: false; errorMessage: string }> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, errorMessage: "Invalid drilldown request." };
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false, errorMessage: "Please sign in to view sessions." };
    const client = await createClient();
    const actor = createAuthenticatedActor(user.id);
    const timezone = await resolveEffectiveTimezone(actor, new SupabaseTimeContextRepository(client), undefined);
    if (!timezone.ok) return { ok: false, errorMessage: "Unable to load time context right now." };
    const now = new Date();
    const window = resolveWorkWindow(parsed.data.range, parsed.data.actor, timezone.data.timezone, now);
    const result = await new SupabaseWorkAnalyticsRepository(client).listWorkDrilldownSlice(actor, {
      window: workWindowQuery(window, now.toISOString()), drilldown: parsed.data.drilldown,
      limit: Math.max(1, Math.min(500, parsed.data.limit ?? 50)),
    });
    return result.ok ? { ok: true, slice: result.value } : { ok: false, errorMessage: "Unable to load sessions right now." };
  } catch {
    return { ok: false, errorMessage: "Unable to load sessions right now." };
  }
}

const moneySchema = z.object({
  mode: z.enum(["periods", "calendar"]),
  range: z.enum(["3p", "6p", "30d", "90d", "ytd"]),
  drilldown: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("period"), periodId: z.string().trim().min(1).max(200) }),
    z.object({ kind: z.literal("day"), localDate: date }),
    z.object({ kind: z.literal("week"), weekStart: date }),
    z.object({ kind: z.literal("category"), category: z.string().trim().min(1).max(64) }),
    z.object({ kind: z.literal("merchant"), label: z.string().trim().min(1).max(200) }),
  ]),
  limit: z.number().int().finite().optional(),
}).strict().refine(({ mode, range }) => (mode === "periods") === (range === "3p" || range === "6p"));

export async function fetchMoneyDrilldownAction(input: {
  mode: MoneyMode;
  range: MoneyRange;
  drilldown: MoneyDrilldownQuery;
  limit?: number;
}): Promise<{ ok: true; slice: MoneyDrilldownSlice } | { ok: false; errorMessage: string }> {
  const parsed = moneySchema.safeParse(input);
  if (!parsed.success) return { ok: false, errorMessage: "Invalid drilldown request." };

  const failure = { ok: false, errorMessage: "Unable to load movements right now." } as const;
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false, errorMessage: "Please sign in to view movements." };
    const client = await createClient();
    const actor = createAuthenticatedActor(user.id);
    const time = await resolveEffectiveTimezone(actor, new SupabaseTimeContextRepository(client), undefined);
    if (!time.ok) return { ok: false, errorMessage: "Unable to load time context right now." };

    const timezone = time.data.fallback === "missing_timezone" ? MONEY_DEFAULT_TIMEZONE : time.data.timezone;
    const { mode, range, drilldown, limit } = parsed.data;
    const window = resolveMoneyWindow({ mode, range, timezone, now: new Date() });
    const result = await new SupabaseMoneyAnalyticsRepository(client).listMoneyDrilldownSlice(actor, {
      window, drilldown, limit: moneyDrilldownLimit(limit),
    });
    return result.ok ? { ok: true, slice: result.value } : failure;
  } catch {
    return failure;
  }
}
