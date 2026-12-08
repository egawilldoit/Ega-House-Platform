import assert from "node:assert/strict";
import test from "node:test";

import type { UpdateTaskInput } from "@ega/contracts/mobile";

import { TASK_MUTATION_RETRY, taskMutationOptions } from "../src/features/tasks/mutations";
import {
  buildTaskListQuery,
  DEFAULT_TASK_LIMIT,
  TASKS_STALE_TIME,
  tasksQueryKey,
} from "../src/features/tasks/queries";

test("active tasks use the canonical activeOnly view", () => {
  const query = buildTaskListQuery("active");
  assert.equal(query.view?.activeOnly, true);
  assert.equal(query.limit, DEFAULT_TASK_LIMIT);
});

test("backlog reuses the active-only view and filters on the client", () => {
  const query = buildTaskListQuery("backlog");
  assert.equal(query.view?.activeOnly, true);
  assert.equal(query.limit, DEFAULT_TASK_LIMIT);
});

test("completed and all filters stay explicit", () => {
  assert.deepEqual(buildTaskListQuery("completed"), {
    status: "done",
    includeArchived: true,
    limit: DEFAULT_TASK_LIMIT,
  });
  assert.deepEqual(buildTaskListQuery("all"), {
    includeArchived: true,
    limit: DEFAULT_TASK_LIMIT,
  });
});

test("the page limit is part of the query and its key", () => {
  assert.equal(DEFAULT_TASK_LIMIT, 50);
  assert.equal(buildTaskListQuery("active", 100).limit, 100);
  assert.deepEqual(tasksQueryKey("active"), ["tasks", "active", 50]);
  assert.notDeepEqual(tasksQueryKey("active"), tasksQueryKey("active", 100));
  assert.notDeepEqual(tasksQueryKey("active"), tasksQueryKey("completed"));
  assert.equal(TASKS_STALE_TIME, 30_000);
});

test("task mutations never retry", () => {
  assert.equal(TASK_MUTATION_RETRY, 0);
  const options = taskMutationOptions(async () => "ok");
  assert.equal(options.retry, 0);
  assert.equal(typeof options.onSettled, "function");
});

test("UpdateTaskInput accepts a title for the unlocked editor", () => {
  const input: UpdateTaskInput = { title: "Renamed task" };
  assert.equal(input.title, "Renamed task");
});
