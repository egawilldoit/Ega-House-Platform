import assert from "node:assert/strict";
import test from "node:test";

import { getTimerContinueCandidate } from "./continue-task";

const tasks = [
  { id: "task-newest", status: "in_progress" },
  { id: "task-older", status: "todo" },
  { id: "task-review", status: "review" },
  { id: "task-done", status: "done" },
  { id: "task-canceled", status: "canceled" },
];

function history(
  ...rows: Array<{ taskId: string; taskTitle?: string; projectName?: string }>
) {
  return rows.map((row) => ({
    taskId: row.taskId,
    taskTitle: row.taskTitle ?? row.taskId,
    projectName: row.projectName ?? "EGA House",
  }));
}

test("returns the most recently tracked startable task with today and lifetime totals", () => {
  const candidate = getTimerContinueCandidate({
    sessionHistory: history(
      { taskId: "task-newest", taskTitle: "Finish the resume card" },
      { taskId: "task-older" },
    ),
    tasks,
    todayTaskBreakdown: [
      { taskId: "task-newest", durationSeconds: 1800 },
      { taskId: "task-older", durationSeconds: 600 },
    ],
    taskTotalDurations: { "task-newest": 7200, "task-older": 900 },
  });

  assert.deepEqual(candidate, {
    taskId: "task-newest",
    taskTitle: "Finish the resume card",
    projectName: "EGA House",
    todaySeconds: 1800,
    totalSeconds: 7200,
  });
});

test("skips completed, canceled, review and missing tasks in favour of the next tracked task", () => {
  const candidate = getTimerContinueCandidate({
    sessionHistory: history(
      { taskId: "task-done" },
      { taskId: "task-canceled" },
      { taskId: "task-review" },
      { taskId: "task-removed" },
      { taskId: "task-older", taskTitle: "Older startable task" },
    ),
    tasks,
    todayTaskBreakdown: [],
    taskTotalDurations: {},
  });

  assert.equal(candidate?.taskId, "task-older");
});

test("reports zero today time when the task was last tracked on an earlier day", () => {
  const candidate = getTimerContinueCandidate({
    sessionHistory: history({ taskId: "task-newest" }),
    tasks,
    todayTaskBreakdown: [{ taskId: "task-older", durationSeconds: 600 }],
    taskTotalDurations: { "task-newest": 5400 },
  });

  assert.equal(candidate?.todaySeconds, 0);
  assert.equal(candidate?.totalSeconds, 5400);
});

test("reports zero lifetime time when the total map has no covered entry", () => {
  const candidate = getTimerContinueCandidate({
    sessionHistory: history({ taskId: "task-newest" }),
    tasks,
    todayTaskBreakdown: [{ taskId: "task-newest", durationSeconds: 90 }],
    taskTotalDurations: {},
  });

  assert.equal(candidate?.todaySeconds, 90);
  assert.equal(candidate?.totalSeconds, 0);
});

test("returns null when there is no completed history or no startable task", () => {
  assert.equal(
    getTimerContinueCandidate({
      sessionHistory: [],
      tasks,
      todayTaskBreakdown: [],
      taskTotalDurations: {},
    }),
    null,
  );

  assert.equal(
    getTimerContinueCandidate({
      sessionHistory: history({ taskId: "task-done" }, { taskId: "task-review" }),
      tasks,
      todayTaskBreakdown: [],
      taskTotalDurations: {},
    }),
    null,
  );
});
