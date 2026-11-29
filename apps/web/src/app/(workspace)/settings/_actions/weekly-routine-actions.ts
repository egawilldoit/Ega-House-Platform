"use server";

import { saveWeeklyRoutineBlock } from "@ega/application";
import type { RoutineFields } from "@ega/domain";
import { revalidatePath } from "next/cache";
import { getTodayScheduleContext } from "@/lib/services/today-schedule-service";

type RoutineFormState = {
  message: string;
  fieldErrors?: Partial<Record<keyof RoutineFields, string>>;
  saved?: boolean;
};

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function updateWeeklyRoutineAction(
  _previous: RoutineFormState, form: FormData,
): Promise<RoutineFormState> {
  const read = (key: string) => String(form.get(key) ?? "").trim();
  const id = read("id") || null;
  if (id && !uuid.test(id)) return { message: "Invalid block." };

  const { actor, repository } = await getTodayScheduleContext();
  if (form.get("operation") === "delete") {
    if (!id) return { message: "Select a block to delete." };
    const result = await repository.deleteRoutine(actor, id);
    if (!result.ok) return { message: "Unable to delete this routine block." };
  } else {
    const kind = read("kind");
    if (kind !== "core" && kind !== "optional" && kind !== "break") {
      return { message: "Check the block fields.", fieldErrors: { kind: "Select a block kind." } };
    }
    const areaId = read("areaId") || null;
    const projectId = read("projectId") || null;
    const fieldErrors: RoutineFormState["fieldErrors"] = {};
    if (areaId && !uuid.test(areaId)) fieldErrors.areaId = "Select an area.";
    if (projectId && !uuid.test(projectId)) fieldErrors.projectId = "Select a project.";
    if (Object.keys(fieldErrors).length) return { message: "Check the block fields.", fieldErrors };

    const result = await saveWeeklyRoutineBlock(actor, repository, id, {
      title: read("title"), kind, areaId, projectId,
      weekdays: form.getAll("weekdays").map(Number),
      startLocalTime: read("startLocalTime"),
      endLocalTime: read("endLocalTime"),
      budgetMinutes: read("budgetMinutes") ? Number(read("budgetMinutes")) : NaN,
      sortOrder: read("sortOrder") ? Number(read("sortOrder")) : NaN,
      enabled: form.has("enabled"),
    });
    if (!result.ok) {
      return {
        message: result.errorMessage,
        fieldErrors: "fieldErrors" in result ? result.fieldErrors : undefined,
      };
    }
  }

  revalidatePath("/settings");
  revalidatePath("/today");
  return { message: "Weekly routine updated.", saved: true };
}
