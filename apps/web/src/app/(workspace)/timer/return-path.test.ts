import assert from "node:assert/strict";
import test from "node:test";

import { getTimerActionReturnPath } from "./return-path";

test("keeps /timer return paths", () => {
  assert.equal(getTimerActionReturnPath("/timer"), "/timer");
  assert.equal(getTimerActionReturnPath("/timer?view=compact"), "/timer?view=compact");
});

test("allows /dashboard return paths for timer actions", () => {
  assert.equal(getTimerActionReturnPath("/dashboard"), "/dashboard");
  assert.equal(
    getTimerActionReturnPath("/dashboard?panel=focus"),
    "/dashboard?panel=focus",
  );
});

test("allows /today return paths for timer actions", () => {
  assert.equal(getTimerActionReturnPath("/today"), "/today");
  assert.equal(
    getTimerActionReturnPath("/today?section=in-progress"),
    "/today?section=in-progress",
  );
});

test("allows /tasks return paths for timer handoff from task surfaces", () => {
  assert.equal(getTimerActionReturnPath("/tasks"), "/tasks");
  assert.equal(
    getTimerActionReturnPath("/tasks?status=todo&layout=kanban#task-1"),
    "/tasks?status=todo&layout=kanban#task-1",
  );
});

test("allows other workspace pages used by the global reminder bar", () => {
  assert.equal(getTimerActionReturnPath("/goals"), "/goals");
  assert.equal(getTimerActionReturnPath("/review"), "/review");
  assert.equal(
    getTimerActionReturnPath("/review/abc?tab=time"),
    "/review/abc?tab=time",
  );
  assert.equal(getTimerActionReturnPath("/analytics"), "/analytics");
  assert.equal(getTimerActionReturnPath("/favorites"), "/favorites");
  assert.equal(getTimerActionReturnPath("/money?month=2026-12"), "/money?month=2026-12");
  assert.equal(getTimerActionReturnPath("/settings"), "/settings");
});

test("falls back to /timer for unsupported return paths", () => {
  assert.equal(getTimerActionReturnPath("/unknown"), "/timer");
  assert.equal(getTimerActionReturnPath("//evil.example/timer"), "/timer");
  assert.equal(getTimerActionReturnPath(""), "/timer");
});

test("keeps /timer paths as-is and falls back for unknown", () => {
  assert.equal(getTimerActionReturnPath("/timer"), "/timer");
  assert.equal(getTimerActionReturnPath("/dashboard"), "/dashboard");
  assert.equal(getTimerActionReturnPath("/today"), "/today");
  assert.equal(getTimerActionReturnPath("/tasks"), "/tasks");
  assert.equal(getTimerActionReturnPath("/unknown"), "/timer");
});
