import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTimerTaskOptions,
  filterTimerTaskOptions,
  getTimerStartEmptyStateCopy,
} from "./task-selection";

test("returns empty-state copy for all-done task list", () => {
  assert.equal(
    getTimerStartEmptyStateCopy(3),
    "No active tasks available. Reopen a task to start a new session.",
  );
});

test("returns empty-state copy for no tasks", () => {
  assert.equal(
    getTimerStartEmptyStateCopy(0),
    "No tasks available yet. Create a task to start tracking focused work.",
  );
});

const options = buildTimerTaskOptions(
  [
    { id: "new", title: "Time tracker", status: "todo", projects: { name: "LIFE" } },
    { id: "old", title: "Plan timer work", status: "in_progress" },
    { id: "review", title: "Review timer", status: "review" },
    { id: "done", title: "Done timer", status: "completed" },
    { id: "canceled", title: "Canceled timer", status: "cancelled" },
  ],
  { new: 30.9, old: -30 },
);

test("keeps startable tasks in creation order and maps their display details", () => {
  assert.deepEqual(options, [
    { id: "new", title: "Time tracker", projectName: "LIFE", trackedSeconds: 30 },
    { id: "old", title: "Plan timer work", projectName: null, trackedSeconds: 0 },
  ]);
});

test("fuzzy search preserves creation order and matches both title and project", () => {
  assert.deepEqual(filterTimerTaskOptions(options, "timer").map(({ id }) => id), ["new", "old"]);
  assert.deepEqual(filterTimerTaskOptions(options, "LIFE tracker").map(({ id }) => id), ["new"]);
  assert.deepEqual(filterTimerTaskOptions(options, "life work"), []);
  assert.deepEqual(filterTimerTaskOptions(options, "   "), options);
});
