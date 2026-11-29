import "server-only";

import { createAuthenticatedActor, getDailySchedule } from "@ega/application";
import { SupabaseTodayReadPort } from "@ega/data-access";
import { requireAuthenticatedUser } from "@/lib/services/auth-service";
import { createClient } from "@/lib/supabase/server";
import { getWebTimeContext } from "@/lib/services/time-context-service";

export async function getTodayScheduleContext() {
  const supabase = await createClient();
  const user = await requireAuthenticatedUser({ supabase });
  return {
    supabase,
    actor: createAuthenticatedActor(user.id),
    repository: new SupabaseTodayReadPort(supabase),
  };
}

export async function getTodayScheduleForWeb() {
  const [context, time] = await Promise.all([getTodayScheduleContext(), getWebTimeContext()]);
  const result = await getDailySchedule(context.actor, context.repository, {
    date: time.localDate,
    timezone: time.timezone,
  });
  return result.ok ? result.data : null;
}

export async function getRunningWorkBlockId(sessionId: string) {
  const { supabase, actor } = await getTodayScheduleContext();
  const result = await supabase.from("task_sessions").select("work_block_id")
    .eq("owner_user_id", actor.userId).eq("id", sessionId).is("ended_at", null).maybeSingle();
  return result.data?.work_block_id ?? null;
}
