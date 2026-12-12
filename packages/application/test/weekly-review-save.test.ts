import assert from "node:assert/strict";
import test from "node:test";
import { saveWeeklyReview } from "../src/weekly-review/save";
import type { WeeklyReviewWrite } from "../src/weekly-review/ports";
const actor = { userId: "owner" };
function storedRow(input: WeeklyReviewWrite) {
  return {
    id: "review",
    weekStart: input.weekStart,
    weekEnd: input.weekEnd,
    summary: input.summary,
    wins: input.wins ?? null,
    blockers: input.blockers ?? null,
    nextSteps: input.nextSteps ?? null,
    createdAt: "now",
    updatedAt: null,
    officialEmailStatus: null,
    officialEmailSentAt: null,
  };
}
test("save uses persisted owner timezone and normalizes review fields", async () => {
  let written: WeeklyReviewWrite | undefined;
  const result = await saveWeeklyReview(actor, {
    timeContext: { getTimezone: async () => ({ ok: true, value: "Asia/Tokyo" }), setTimezone: async () => ({ ok: true, value: "UTC" }) },
    weeklyReview: { upsertReview: async (receivedActor, input) => {
      assert.equal(receivedActor.userId, "owner"); written = input;
      return { ok: true, value: storedRow(input) };
    } },
  }, { weekOf: "2026-01-14", summary: " Summary ", wins: " ", blockers: " Waiting " });
  assert.equal(result.ok, true);
  assert.deepEqual(written, { weekStart: "2026-01-12", weekEnd: "2026-01-18", summary: "Summary", wins: null, blockers: "Waiting" });
});

test("omitted review fields stay undefined so the repository can preserve them", async () => {
  let written: WeeklyReviewWrite | undefined;
  const result = await saveWeeklyReview(actor, {
    timeContext: { getTimezone: async () => ({ ok: true, value: "UTC" }), setTimezone: async () => ({ ok: true, value: "UTC" }) },
    weeklyReview: { upsertReview: async (_receivedActor, input) => {
      written = input;
      return { ok: true, value: storedRow(input) };
    } },
  }, { weekOf: "2026-01-14", summary: "Updated" });
  assert.equal(result.ok, true);
  assert.equal("wins" in (written ?? {}), false);
  assert.equal("blockers" in (written ?? {}), false);
  assert.equal("nextSteps" in (written ?? {}), false);
});

test("explicit null clears only the named review field", async () => {
  let written: WeeklyReviewWrite | undefined;
  await saveWeeklyReview(actor, {
    timeContext: { getTimezone: async () => ({ ok: true, value: "UTC" }), setTimezone: async () => ({ ok: true, value: "UTC" }) },
    weeklyReview: { upsertReview: async (_receivedActor, input) => {
      written = input;
      return { ok: true, value: storedRow(input) };
    } },
  }, { weekOf: "2026-01-14", summary: "Updated", wins: null });
  assert.equal(written?.wins, null);
  assert.equal("blockers" in (written ?? {}), false);
  assert.equal("nextSteps" in (written ?? {}), false);
});
test("invalid input never reaches persistence", async () => {
  for (const input of [{ summary: " " }, { summary: "ok", weekOf: "2026-02-30" }, { summary: "ok", timezone: "invalid" }, { summary: "x".repeat(8001) }]) {
    const result = await saveWeeklyReview(actor, {
      timeContext: { getTimezone: async () => { throw new Error("must not read"); }, setTimezone: async () => { throw new Error("must not write"); } },
      weeklyReview: { upsertReview: async () => { throw new Error("must not persist"); } },
    }, input);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "validation");
  }
});
