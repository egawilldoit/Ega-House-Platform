import "server-only";

import { createAuthenticatedActor, getGoalsReadModel } from "@ega/application";
import { SupabaseGoalsRepository, SupabaseTodayReadPort } from "@ega/data-access";
import { getWeekWindow } from "@ega/domain/time-context";

import { getWebEvidenceReview } from "./evidence-review-service";
import { requireAuthenticatedUser } from "./auth-service";
import { createClient } from "@/lib/supabase/server";

export async function getTodayWeeklyObjectives(date: string, timezone: string) {
  const { weekStart } = getWeekWindow(timezone, date);
  const supabase = await createClient();
  const user = await requireAuthenticatedUser({ supabase });
  const actor = createAuthenticatedActor(user.id);
  const repository = new SupabaseTodayReadPort(supabase);
  const [goals, completedBlocks, evidenceReview] = await Promise.all([
    getGoalsReadModel(actor, new SupabaseGoalsRepository(supabase), "active"),
    repository.listCompletedRoutineBlocks(actor, weekStart, date),
    getWebEvidenceReview({ startLocalDate: weekStart, endLocalDate: date }),
  ]);

  const habits = new Map<string, { key: string; title: string; completedDates: Set<string> }>();
  if (completedBlocks.ok) {
    for (const block of completedBlocks.value) {
      const key = block.routineBlockId ?? block.title;
      const habit = habits.get(key) ?? { key, title: block.title, completedDates: new Set<string>() };
      habit.title = block.title;
      habit.completedDates.add(block.localDate);
      habits.set(key, habit);
    }
  }

  return {
    goals: goals.ok ? goals.data.goals : null,
    habits: completedBlocks.ok ? [...habits.values()] : null,
    work: evidenceReview.data?.work ?? null,
  };
}
