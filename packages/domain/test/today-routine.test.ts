import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";

import { canTransitionWorkBlock, projectRoutineBlocks, type RoutineBlock } from "../src/today-routine";

const block: RoutineBlock = {
  id: "routine", title: "Core", kind: "core", weekdays: [7],
  startLocalTime: "02:15", endLocalTime: "03:45", budgetMinutes: 90,
  projectId: null, areaId: null, sortOrder: 0, enabled: true,
};

test("a routine start in a spring gap uses the first valid wall minute", () => {
  const [projected] = projectRoutineBlocks([block], "2026-03-08", "America/New_York");
  deepEqual([projected?.startsAt, projected?.endsAt], ["2026-03-08T07:00:00.000Z", "2026-03-08T07:45:00.000Z"]);
});

test("a repeated fall wall time uses its earlier UTC occurrence", () => {
  const [projected] = projectRoutineBlocks([{ ...block, startLocalTime: "01:15", endLocalTime: "02:15" }], "2026-11-01", "America/New_York");
  deepEqual([projected?.startsAt, projected?.endsAt], ["2026-11-01T05:15:00.000Z", "2026-11-01T07:15:00.000Z"]);
});

test("routine projects only enabled templates on the requested ISO weekday", () => {
  const sunday = projectRoutineBlocks([block, { ...block, id: "disabled", enabled: false }], "2026-11-01", "UTC");
  deepEqual(sunday.map(({ id }) => id), ["routine"]);
  deepEqual(projectRoutineBlocks([block], "2026-11-02", "UTC"), []);
});

test("terminal work blocks cannot restart or change their outcome", () => {
  equal(canTransitionWorkBlock("planned", "active"), true);
  equal(canTransitionWorkBlock("active", "skipped"), true);
  equal(canTransitionWorkBlock("planned", "completed"), true);
  equal(canTransitionWorkBlock("completed", "active"), false);
  equal(canTransitionWorkBlock("skipped", "completed"), false);
});
