import assert from "node:assert/strict";
import test from "node:test";

import {
  completeStoppedTaskById,
  handleStoppedTimerOutcomeByTaskId,
  submitStoppedTimerOutcomeWithDependencies,
} from "./actions";

test("completeStoppedTaskById marks a stopped task done via shared task update service", async () => {
  const calls = {
    markTaskDone: [] as string[],
  };

  const result = await completeStoppedTaskById("task-1", {
    markTaskDone: async (taskId: string) => {
      calls.markTaskDone.push(taskId);
      return { errorMessage: null };
    },
    resumeTask: async () => ({ errorMessage: null }),
    blockTask: async () => ({ errorMessage: null }),
  });

  assert.equal(result.errorMessage, null);
  assert.deepEqual(calls.markTaskDone, ["task-1"]);
});

test("completeStoppedTaskById returns transition errors", async () => {
  let markDoneCalled = false;

  const result = await completeStoppedTaskById("task-1", {
    markTaskDone: async () => {
      markDoneCalled = true;
      return { errorMessage: "Unable to update task right now." };
    },
    resumeTask: async () => ({ errorMessage: null }),
    blockTask: async () => ({ errorMessage: null }),
  });

  assert.equal(result.errorMessage, "Unable to update task right now.");
  assert.equal(markDoneCalled, true);
});

test("handleStoppedTimerOutcomeByTaskId marks stopped task blocked with a reason", async () => {
  const calls = {
    blockTask: [] as Array<{ taskId: string; blockedReason: string }>,
  };

  const result = await handleStoppedTimerOutcomeByTaskId(
    "task-1",
    "blocked",
    "Waiting on vendor",
    {
      markTaskDone: async () => ({ errorMessage: null }),
      resumeTask: async () => ({ errorMessage: null }),
      blockTask: async (taskId: string, reason: string) => {
        calls.blockTask.push({ taskId, blockedReason: reason });
        return { errorMessage: null };
      },
    },
  );

  assert.equal(result.errorMessage, null);
  assert.deepEqual(calls.blockTask, [
    { taskId: "task-1", blockedReason: "Waiting on vendor" },
  ]);
});

test("handleStoppedTimerOutcomeByTaskId requires blocked reason", async () => {
  let updateCalled = false;

  const result = await handleStoppedTimerOutcomeByTaskId("task-1", "blocked", " ", {
    markTaskDone: async () => ({ errorMessage: null }),
    resumeTask: async () => ({ errorMessage: null }),
    blockTask: async () => {
      updateCalled = true;
      return { errorMessage: null };
    },
  });

  assert.equal(result.errorMessage, "Blocked reason is required when status is Blocked.");
  assert.equal(updateCalled, false);
});

function createOutcomeDependencies() {
  const calls = {
    notes: [] as Array<{ sessionId: string; taskId: string; note: string }>,
    updates: [] as string[],
  };
  const dependencies = {
    saveTimerSessionHandoffNote: async (input: {
      sessionId: string;
      taskId: string;
      note: string;
    }) => {
      calls.notes.push(input);
      return { errorMessage: null };
    },
    markTaskDone: async (taskId: string) => {
      calls.updates.push(`done:${taskId}`);
      return { errorMessage: null };
    },
    resumeTask: async (taskId: string) => {
      calls.updates.push(`in_progress:${taskId}`);
      return { errorMessage: null };
    },
    blockTask: async (taskId: string, reason: string) => {
      calls.updates.push(`blocked:${taskId}:${reason}`);
      return { errorMessage: null };
    },
  };
  return { calls, dependencies };
}

test("submitStoppedTimerOutcomeWithDependencies saves the note on the stopped session before the outcome", async () => {
  const { calls, dependencies } = createOutcomeDependencies();

  const result = await submitStoppedTimerOutcomeWithDependencies(
    {
      taskId: "task-1",
      outcome: "in_progress",
      sessionId: "session-stopped",
      handoffNote: "  Next: finish the resume card  ",
    },
    dependencies,
  );

  assert.equal(result.errorMessage, null);
  assert.deepEqual(calls.notes, [
    {
      sessionId: "session-stopped",
      taskId: "task-1",
      note: "  Next: finish the resume card  ",
    },
  ]);
  assert.deepEqual(calls.updates, ["in_progress:task-1"]);
});

test("submitStoppedTimerOutcomeWithDependencies skips the note write when the note is blank", async () => {
  const { calls, dependencies } = createOutcomeDependencies();

  const result = await submitStoppedTimerOutcomeWithDependencies(
    {
      taskId: "task-1",
      outcome: "done",
      sessionId: "session-stopped",
      handoffNote: "   ",
    },
    dependencies,
  );

  assert.equal(result.errorMessage, null);
  assert.deepEqual(calls.notes, []);
  assert.deepEqual(calls.updates, ["done:task-1"]);
});

test("submitStoppedTimerOutcomeWithDependencies reports a note failure before changing task status", async () => {
  let updateCalled = false;
  const result = await submitStoppedTimerOutcomeWithDependencies(
    {
      taskId: "task-1",
      outcome: "done",
      sessionId: "session-stopped",
      handoffNote: "note",
    },
    {
      saveTimerSessionHandoffNote: async () => ({
        errorMessage: "Unable to save the handoff note right now.",
      }),
      markTaskDone: async () => {
        updateCalled = true;
        return { errorMessage: null };
      },
      resumeTask: async () => ({ errorMessage: null }),
      blockTask: async () => ({ errorMessage: null }),
    },
  );

  assert.equal(result.errorMessage, "Unable to save the handoff note right now.");
  assert.equal(updateCalled, false);
});

test("handleStoppedTimerOutcomeByTaskId leaves task unchanged for no_change", async () => {
  let updateCalled = false;

  const result = await handleStoppedTimerOutcomeByTaskId("task-1", "no_change", null, {
    markTaskDone: async () => {
      updateCalled = true;
      return { errorMessage: null };
    },
    resumeTask: async () => {
      updateCalled = true;
      return { errorMessage: null };
    },
    blockTask: async () => {
      updateCalled = true;
      return { errorMessage: null };
    },
  });

  assert.equal(result.errorMessage, null);
  assert.equal(updateCalled, false);
});
