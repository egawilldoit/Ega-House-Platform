import assert from "node:assert/strict";
import test from "node:test";

import { TASK_MUTATION_RETRY, taskMutationOptions } from "../src/features/tasks/mutations";
import {
  buildTaskListQuery,
  TASKS_STALE_TIME,
  tasksQueryKey,
} from "../src/features/tasks/queries";

test("active tasks use the canonical activeOnly view", () => {
  const query = buildTaskListQuery("active");
  assert.equal(query.view?.activeOnly, true);
  assert.equal(query.limit, 100);
});

test("completed and all filters stay explicit", () => {
  assert.deepEqual(buildTaskListQuery("completed"), {
    status: "done",
    includeArchived: true,
    limit: 100,
  });
  assert.deepEqual(buildTaskListQuery("all"), { includeArchived: true, limit: 100 });
});

test("each filter has an isolated query key", () => {
  assert.deepEqual(tasksQueryKey("active"), ["tasks", "active"]);
  assert.notDeepEqual(tasksQueryKey("active"), tasksQueryKey("completed"));
  assert.equal(TASKS_STALE_TIME, 30_000);
});

test("task mutations never retry", () => {
  assert.equal(TASK_MUTATION_RETRY, 0);
  const options = taskMutationOptions(async () => "ok");
  assert.equal(options.retry, 0);
  assert.equal(typeof options.onSettled, "function");
});
