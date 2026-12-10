import assert from "node:assert/strict";
import test from "node:test";
import { saveWeeklyReview } from "../src/weekly-review/save";
import type { WeeklyReviewWrite } from "../src/weekly-review/ports";
const actor = { userId: "owner" };
test("save uses persisted owner timezone and normalizes review fields", async () => {
  let written: WeeklyReviewWrite | undefined;
  const result = await saveWeeklyReview(actor, {
    timeContext: { getTimezone: async () => ({ ok: true, value: "Asia/Tokyo" }), setTimezone: async () => ({ ok: true, value: "UTC" }) },
    weeklyReview: { upsertReview: async (receivedActor, input) => {
      assert.equal(receivedActor.userId, "owner"); written = input;
      return { ok: true, value: { id: "review", ...input, createdAt: "now", updatedAt: null, officialEmailStatus: null, officialEmailSentAt: null } };
    } },
  }, { weekOf: "2026-01-14", summary: " Summary ", wins: " ", blockers: " Waiting " });
  assert.equal(result.ok, true);
  assert.deepEqual(written, { weekStart: "2026-01-12", weekEnd: "2026-01-18", summary: "Summary", wins: null, blockers: "Waiting", nextSteps: null });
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
