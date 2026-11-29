import assert from "node:assert/strict";
import test from "node:test";

import {
  filterTimerTaskOptions,
  getTimerStartEmptyStateCopy,
  getTimerStartTaskOptions,
  isTaskCompletedForTimerStart,
  rankTimerTaskOptions,
} from "./task-selection";

test("recognizes completed statuses as not eligible for timer start", () => {
  assert.equal(isTaskCompletedForTimerStart("done"), true);
  assert.equal(isTaskCompletedForTimerStart("completed"), true);
  assert.equal(isTaskCompletedForTimerStart("complete"), true);
  assert.equal(isTaskCompletedForTimerStart("in_progress"), false);
});

test("keeps incomplete tasks and excludes completed tasks from timer start options", () => {
  const options = getTimerStartTaskOptions([
    { id: "task-1", title: "Todo task", status: "todo" },
    { id: "task-2", title: "In progress task", status: "in_progress" },
    { id: "task-3", title: "Done task", status: "done" },
    { id: "task-4", title: "Completed task", status: "completed" },
  ]);

  assert.deepEqual(
    options.map((task) => task.id),
    ["task-1", "task-2"],
  );
});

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

const groupedTasks = [
  { id: "a", title: "Alpha planning", status: "in_progress", projects: { name: "LIFE" } },
  { id: "b", title: "Beta refactor", status: "todo", projects: { name: "LIFE" } },
  { id: "c", title: "Gamma review", status: "in_progress", projects: { name: "GRID" } },
  { id: "d", title: "Delta docs", status: "todo", projects: null },
  { id: "e", title: "Epsilon audit", status: "review", projects: { name: "OPS" } },
  { id: "f", title: "Zeta polish", status: "review", projects: { name: "OPS" } },
  { id: "g", title: "Eta rollout", status: "in_progress", projects: { name: "OPS" } },
  { id: "done", title: "Done task", status: "done", projects: { name: "LIFE" } },
] as const;

test("default order is recently tracked, then in progress, then all open tasks", () => {
  const options = rankTimerTaskOptions(groupedTasks, {
    // Duplicates, completed and unknown ids must not create groups or repeats.
    recentTaskIds: ["f", "f", "a", "done", "missing", "c", "b", "e", "g", "d"],
  });

  assert.deepEqual(
    options.map((option) => [option.id, option.group]),
    [
      ["f", "recent"],
      ["a", "recent"],
      ["c", "recent"],
      ["b", "recent"],
      ["e", "recent"],
      ["g", "in-progress"],
      ["d", "open"],
    ],
  );
});

test("recently tracked keeps the five most recent distinct eligible tasks, most recent first", () => {
  const recentTaskIds = ["e", "d", "c", "b", "a", "f", "g"];
  const options = rankTimerTaskOptions(groupedTasks, { recentTaskIds });

  assert.deepEqual(
    options.filter((option) => option.group === "recent").map((option) => option.id),
    ["e", "d", "c", "b", "a"],
  );
  assert.equal(options.filter((option) => option.group === "recent").length, 5);
});

test("a task appears in only its first group", () => {
  const options = rankTimerTaskOptions(groupedTasks, { recentTaskIds: ["c"] });
  const ids = options.map((option) => option.id);

  assert.equal(ids.filter((id) => id === "c").length, 1);
  assert.equal(options.find((option) => option.id === "c")?.group, "recent");
});

test("maps project name and cumulative tracked seconds for display", () => {
  const options = rankTimerTaskOptions(groupedTasks, {
    trackedSecondsById: { a: 5400, b: -30, c: 30.9, missing: 100 },
  });

  assert.equal(options.find((option) => option.id === "a")?.projectName, "LIFE");
  assert.equal(options.find((option) => option.id === "d")?.projectName, null);
  assert.equal(options.find((option) => option.id === "a")?.trackedSeconds, 5400);
  assert.equal(options.find((option) => option.id === "b")?.trackedSeconds, 0);
  assert.equal(options.find((option) => option.id === "c")?.trackedSeconds, 30);
});

test("an empty or whitespace query keeps the default grouped order", () => {
  const base = rankTimerTaskOptions(groupedTasks, { recentTaskIds: ["a"] });
  const empty = rankTimerTaskOptions(groupedTasks, { recentTaskIds: ["a"], query: "   " });

  assert.deepEqual(empty, base);
});

test("fuzzy-matches title substrings case-insensitively", () => {
  const options = rankTimerTaskOptions(groupedTasks, { query: "REFACT" });

  assert.deepEqual(
    options.map((option) => option.id),
    ["b"],
  );
});

test("fuzzy-matches ordered title subsequences", () => {
  const tasks = [
    { id: "ship", title: "Ship the timer combobox", status: "todo", projects: null },
    { id: "other", title: "Review session filters", status: "todo", projects: null },
  ];

  assert.deepEqual(
    rankTimerTaskOptions(tasks, { query: "shtc" }).map((option) => option.id),
    ["ship"],
  );
});

test("matches project names as well as titles", () => {
  const options = rankTimerTaskOptions(groupedTasks, { query: "grid" });

  assert.deepEqual(
    options.map((option) => option.id),
    ["c"],
  );
});

test("every query token must match the title or the project", () => {
  assert.deepEqual(
    rankTimerTaskOptions(groupedTasks, { query: "life refactor" }).map((option) => option.id),
    ["b"],
  );
  assert.deepEqual(rankTimerTaskOptions(groupedTasks, { query: "grid refactor" }), []);
});

test("substring hits rank above subsequence hits", () => {
  const tasks = [
    { id: "subsequence", title: "Time tracker", status: "todo", projects: null },
    { id: "substring", title: "Plan timer work", status: "todo", projects: null },
  ];

  assert.deepEqual(
    rankTimerTaskOptions(tasks, { query: "timer" }).map((option) => option.id),
    ["substring", "subsequence"],
  );
});

test("no match returns no options", () => {
  assert.deepEqual(rankTimerTaskOptions(groupedTasks, { query: "no-such-task-xyz" }), []);
});

test("completed tasks never appear even when they are recent", () => {
  const options = rankTimerTaskOptions(groupedTasks, { recentTaskIds: ["done"] });

  assert.ok(options.every((option) => option.id !== "done"));
});

test("applies the option limit after ranking", () => {
  const options = rankTimerTaskOptions(groupedTasks, {
    recentTaskIds: ["f"],
    limit: 2,
  });

  assert.deepEqual(
    options.map((option) => option.id),
    ["f", "a"],
  );
});

test("filterTimerTaskOptions re-ranks already-grouped options", () => {
  const base = rankTimerTaskOptions(groupedTasks, { recentTaskIds: ["f", "a"] });
  const filtered = filterTimerTaskOptions(base, "ops");

  assert.deepEqual(
    filtered.map((option) => option.id),
    ["f", "g", "e"],
  );
  assert.deepEqual(filterTimerTaskOptions(base, ""), base);
});
