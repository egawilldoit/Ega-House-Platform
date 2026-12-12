import { getLocalDateInTimezone, getWeekWindow, isIsoDate, isValidIANATimeZone } from "@ega/domain/time-context";
import type { AuthenticatedActor } from "../auth/actor";
import { applicationFailure, applicationSuccess, type ApplicationResult } from "../shared/result";
import { resolveEffectiveTimezone, type TimeContextRepository } from "../shared/time-context";
import type { WeeklyReviewRow, WeeklyReviewWriteRepository } from "./ports";

export type SaveWeeklyReviewInput = Readonly<{
  weekOf?: string;
  timezone?: string;
  summary: string;
  wins?: string | null;
  blockers?: string | null;
  nextSteps?: string | null;
}>;

export async function saveWeeklyReview(
  actor: AuthenticatedActor,
  deps: { weeklyReview: WeeklyReviewWriteRepository; timeContext: TimeContextRepository },
  input: SaveWeeklyReviewInput,
): Promise<ApplicationResult<WeeklyReviewRow>> {
  if (input.weekOf !== undefined && !isIsoDate(input.weekOf)) {
    return applicationFailure("weekOf must be a real calendar date in YYYY-MM-DD form.", "validation");
  }
  if (input.timezone !== undefined && !isValidIANATimeZone(input.timezone)) {
    return applicationFailure("timezone must be a valid IANA timezone.", "validation");
  }
  const summary = typeof input.summary === "string" ? input.summary.trim() : "";
  if (!summary || summary.length > 8000) return applicationFailure("Summary must contain 1 to 8000 characters.", "validation");
  for (const key of ["wins", "blockers", "nextSteps"] as const) {
    const value = input[key];
    if (value !== undefined && value !== null && (typeof value !== "string" || value.length > 8000)) {
      return applicationFailure(`${key} must be text of at most 8000 characters or null.`, "validation");
    }
  }
  const timezone = await resolveEffectiveTimezone(actor, deps.timeContext, input.timezone);
  if (!timezone.ok) return timezone;
  const weekOf = input.weekOf ?? getLocalDateInTimezone(new Date(), timezone.data.timezone);
  const window = getWeekWindow(timezone.data.timezone, weekOf);
  // Omitted fields stay `undefined` so the repository preserves whatever is
  // already stored for (owner, weekStart). Explicit null/"" clears the field;
  // a brand-new row defaults omitted fields to null at the database layer.
  const optionalText = (value: string | null | undefined): string | null | undefined => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    return value.trim() || null;
  };
  const result = await deps.weeklyReview.upsertReview(actor, {
    weekStart: window.weekStart, weekEnd: window.weekEnd, summary,
    ...(input.wins !== undefined ? { wins: optionalText(input.wins) } : {}),
    ...(input.blockers !== undefined ? { blockers: optionalText(input.blockers) } : {}),
    ...(input.nextSteps !== undefined ? { nextSteps: optionalText(input.nextSteps) } : {}),
  });
  if (!result.ok) return applicationFailure("Unable to save weekly review.", result.error.code);
  return applicationSuccess(result.value);
}
