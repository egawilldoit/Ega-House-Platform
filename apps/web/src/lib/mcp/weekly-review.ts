import { createAuthenticatedActor } from "@ega/application/auth/actor";
import { getWeeklyReviewReadModel } from "@ega/application/weekly-review/read-model";
import { saveWeeklyReview, type SaveWeeklyReviewInput } from "@ega/application/weekly-review/save";
import { SupabaseWeeklyReviewRepository, SupabaseWeeklyReviewTaskRepository, SupabaseExecutionEvidenceRepository, SupabaseTimeContextRepository } from "@ega/data-access";
import type { SupabaseClient } from "@supabase/supabase-js";

export type WeeklyReviewInput = { weekOf?: string; timezone?: string; includePastReviews?: boolean };

export async function readWeeklyReview(client: SupabaseClient, ownerUserId: string, input: WeeklyReviewInput) {
  const result = await getWeeklyReviewReadModel(createAuthenticatedActor(ownerUserId), {
    weeklyReview: new SupabaseWeeklyReviewRepository(client),
    weeklyTasks: new SupabaseWeeklyReviewTaskRepository(client),
    executionEvidence: new SupabaseExecutionEvidenceRepository(client),
    timeContext: new SupabaseTimeContextRepository(client),
  }, { ...input, includePastReviews: input.includePastReviews ?? false });
  if (!result.ok) throw new Error("Failed to load weekly review.");
  // Maps are internal calculation evidence and do not serialize over MCP.
  const review = result.data;
  return {
    window: review.window,
    completedTasks: review.completedTasks,
    stats: review.stats,
    trackedLabel: review.trackedLabel,
    mostTracked: review.mostTracked,
    estimateAccuracy: review.estimateAccuracy,
    routine: review.routine,
    comparison: review.comparison,
    savedReview: review.savedReview,
    generatedDraft: review.generatedDraft,
    pastReviews: review.pastReviews,
  };
}

export async function writeWeeklyReview(client: SupabaseClient, ownerUserId: string, input: SaveWeeklyReviewInput) {
  return saveWeeklyReview(createAuthenticatedActor(ownerUserId), {
    weeklyReview: new SupabaseWeeklyReviewRepository(client),
    timeContext: new SupabaseTimeContextRepository(client),
  }, input);
}
