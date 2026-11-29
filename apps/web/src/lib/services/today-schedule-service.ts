import "server-only";

import { createAuthenticatedActor, getDailySchedule } from "@ega/application";
import { SupabaseProjectsRepository, SupabaseTodayReadPort } from "@ega/data-access";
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

export async function loadRoutineEditor() {
  const { actor, repository, supabase } = await getTodayScheduleContext();
  const scopes = new SupabaseProjectsRepository(supabase);
  const [blocks, areas, projects] = await Promise.all([
    repository.listRoutine(actor),
    scopes.listAreas(actor),
    scopes.listProjects(actor, "all"),
  ]);
  return blocks.ok && areas.ok && projects.ok
    ? { blocks: blocks.value, areas: areas.value, projects: projects.value }
    : null;
}
