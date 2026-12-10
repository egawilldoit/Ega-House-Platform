import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateExecutionEvidenceForWindow,
  type ExecutionEvidenceSessionRow,
} from "../src/shared/execution-evidence";
import { buildWeeklyRoutineEvidence } from "../src/weekly-review/evidence-review";
import type { WeeklyRoutineBlock } from "../src/weekly-review/ports";

test("weekly routine reports block and area seconds while preserving the canonical weekly total", () => {
  const window = { startIso: "2026-11-23T05:00:00Z", endIso: "2026-11-30T05:00:00Z" };
  const core: WeeklyRoutineBlock = {
    id: "core", localDate: "2026-11-23", title: "Core", kind: "core",
    status: "completed", budgetMinutes: 30,
    endsAt: "2026-11-23T06:00:00Z", updatedAt: "2026-11-23T05:40:00Z",
    areaId: "work", areaName: "Work",
  };
  const blocks: WeeklyRoutineBlock[] = [
    core,
    { ...core, id: "skipped", status: "skipped", updatedAt: core.endsAt },
    { ...core, id: "planned", status: "planned", budgetMinutes: 1 },
  ];
  const session: ExecutionEvidenceSessionRow = {
    task_id: "task", started_at: "2026-11-23T05:00:00Z", ended_at: "2026-11-23T05:10:00Z",
    duration_seconds: 600, work_block_id: core.id,
  };
  const sessions: ExecutionEvidenceSessionRow[] = [
    session,
    { ...session, work_block_id: "planned", started_at: "2026-11-23T05:00:00Z", ended_at: "2026-11-23T05:02:00Z", duration_seconds: 120 },
    {
      ...session, work_block_id: "prior", started_at: "2026-11-23T04:55:00Z",
      ended_at: "2026-11-23T05:05:00Z",
      workBlock: { title: "Prior week", areaId: null, areaName: null },
    },
    { ...session, work_block_id: null },
    { ...session, ended_at: null, duration_seconds: null },
  ];

  const canonical = calculateExecutionEvidenceForWindow(sessions, window);
  const routine = buildWeeklyRoutineEvidence(blocks, sessions, window, canonical.totalTrackedSeconds);
  assert.deepEqual(routine.core, { planned: 1, completed: 1, skipped: 1, active: 0 });
  assert.deepEqual(routine.byBlock.map(({ id, trackedSeconds }) => [id, trackedSeconds]), [
    ["core", 600], ["prior", 300], ["planned", 120],
  ]);
  assert.deepEqual(routine.byArea.map(({ id, trackedSeconds }) => [id, trackedSeconds]), [
    ["work", 720], [null, 300],
  ]);
  assert.equal(routine.attributedSeconds, 1020);
  assert.equal(routine.unallocatedSeconds, 600);
  assert.equal(routine.attributedSeconds + routine.unallocatedSeconds, canonical.totalTrackedSeconds);
  assert.equal(routine.plannedVsActual.plannedCoreMinutes, 61);
  assert.equal(routine.plannedVsActual.trackedSeconds, 720);
  assert.deepEqual(routine.plannedVsActual.byArea, [{ id: "work", name: "Work", plannedMinutes: 61, trackedSeconds: 720, earlyReleasedMinutes: 20, overtimeSeconds: 60 }]);
  assert.equal(routine.plannedVsActual.byBlock.find((block) => block.id === "skipped")?.trackedSeconds, 0);
  assert.equal(routine.earlyReleasedMinutes, 20);
  assert.equal(routine.overtimeSeconds, 60);
});
