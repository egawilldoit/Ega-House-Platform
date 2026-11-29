import "server-only";

import { createAuthenticatedActor } from "@ega/application";
import { SupabaseTodayReadPort } from "@ega/data-access";
import { requireAuthenticatedUser } from "@/lib/services/auth-service";
import { createClient } from "@/lib/supabase/server";

export async function getTodayScheduleContext() {
  const supabase = await createClient();
  const user = await requireAuthenticatedUser({ supabase });
  return {
    supabase,
    actor: createAuthenticatedActor(user.id),
    repository: new SupabaseTodayReadPort(supabase),
  };
}
