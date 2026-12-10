import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_PERSONAL_OPERATIONS } from "@ega/domain";

import type { WorkAnalyticsData, WorkSessionRow } from "../src/analytics/ports";
import { createAuthenticatedActor } from "../src/auth/actor";
import {
  buildWorkAnalyticsReport,
  filterWorkDrilldownRows,
  loadWorkAnalyticsReport,
  workWindowQuery,
  resolveWorkWindow,
} from "../src/analytics/work-report";
import { validateCustomDateRange } from "../src/analytics/ports";

const NOW = new Date("2026-06-15T12:00:00.000Z"); // Monday

function session(
  partial: Partial<WorkSessionRow> & Pick<WorkSessionRow, "id" | "startedAtIso">,
): WorkSessionRow {
  return {
    taskId: "task-1",
    workBlockId: null,
    endedAtIso: null,
    actorKind: "owner",
    ...partial,
  };
}

function closed(id: string, startIso: string, endIso: string, extra: Partial<WorkSessionRow> = {}): WorkSessionRow {
  return session({ id, startedAtIso: startIso, endedAtIso: endIso, ...extra });
}

function baseData(overrides: Partial<WorkAnalyticsData> = {}): WorkAnalyticsData {
  return {
    sessions: [],
    tasks: [],
    statusEvents: [],
    workBlocks: [],
    checkins: [],
    projects: [],
    goals: [],
    areas: [],
    ...overrides,
  };
}

test("resolveWorkWindow computes rolling and YTD local windows with previous equal window", () => {
  const w7 = resolveWorkWindow("7d", "owner", "UTC", NOW);
  assert.equal(w7.startDate, "2026-06-09");
  assert.equal(w7.endDateExclusive, "2026-06-16");
  assert.equal(w7.previousStartDate, "2026-06-02");
  assert.equal(w7.previousEndDateExclusive, "2026-06-09");
  assert.equal(w7.dayCount, 7);

  const ytd = resolveWorkWindow("ytd", "all", "UTC", NOW);
  assert.equal(ytd.startDate, "2026-01-01");
  assert.equal(ytd.dayCount, 166);
  assert.equal(ytd.previousEndDateExclusive, "2026-01-01");
});

test("totals, deltas, daily series and deep-work ratio (fixed clock)", () => {
  const window = resolveWorkWindow("30d", "owner", "UTC", NOW);
  const data = baseData({
    sessions: [
      closed("prev", "2026-05-10T09:00:00.000Z", "2026-05-10T10:00:00.000Z"), // previous window, 1h
      closed("deep", "2026-06-14T09:00:00.000Z", "2026-06-14T09:30:00.000Z"), // current, exactly 30m deep
      closed("frag", "2026-06-15T09:00:00.000Z", "2026-06-15T09:29:00.000Z"), // current, 29m fragmented
    ],
  });
  const report = buildWorkAnalyticsReport(data, window, { now: NOW });
  assert.equal(report.focus.totalTrackedSeconds, 1800 + 1740);
  assert.equal(report.focus.previousTotalTrackedSeconds, 3600);
  assert.equal(report.focus.deltaSeconds, 3540 - 3600);
  assert.equal(report.focus.deepWorkSeconds, 1800);
  assert.equal(report.focus.fragmentedSeconds, 1740);
  assert.ok((report.focus.deepWorkRatioPercent ?? 0) > 50);
  const jun14 = report.dailySeries.find((d) => d.date === "2026-06-14");
  assert.equal(jun14?.trackedSeconds, 1800);
  assert.equal(report.dailySeries.length, 30);
  assert.ok(report.dailySeries.every((d, i, arr) => i === 0 || arr[i - 1]!.date < d.date));
});

test("actor=owner excludes agent sessions; actor=all includes them", () => {
  const sessions = [
    closed("own", "2026-06-15T08:00:00.000Z", "2026-06-15T09:00:00.000Z", { actorKind: "owner" }),
    closed("agent", "2026-06-15T09:00:00.000Z", "2026-06-15T10:00:00.000Z", { actorKind: "agent" }),
  ];
  const ownerWindow = resolveWorkWindow("30d", "owner", "UTC", NOW);
  const allWindow = resolveWorkWindow("30d", "all", "UTC", NOW);
  assert.equal(
    buildWorkAnalyticsReport(baseData({ sessions }), ownerWindow, { now: NOW }).focus.totalTrackedSeconds,
    3600,
  );
  assert.equal(
    buildWorkAnalyticsReport(baseData({ sessions }), allWindow, { now: NOW }).focus.totalTrackedSeconds,
    7200,
  );
});

test("open session counts only for the current local day, never historical days", () => {
  const window = resolveWorkWindow("7d", "owner", "UTC", NOW);
  const data = baseData({
    sessions: [session({ id: "open", startedAtIso: "2026-06-14T23:00:00.000Z", endedAtIso: null })],
  });
  const report = buildWorkAnalyticsReport(data, window, { now: NOW });
  const yesterday = report.dailySeries.find((d) => d.date === "2026-06-14");
  const today = report.dailySeries.find((d) => d.date === "2026-06-15");
  assert.equal(yesterday?.trackedSeconds, 0);
  assert.equal(today?.trackedSeconds, 12 * 3600); // midnight -> now (12:00)
});

test("cross-midnight + DST spring-forward splitting in owner timezone", () => {
  const now = new Date("2026-03-09T15:00:00.000Z");
  const window = resolveWorkWindow("30d", "owner", "America/New_York", now);
  const data = baseData({
    // 22:00 EST Mar 7 -> 03:30 EDT Mar 8 (spring-forward day): 2h + 2.5h real.
    sessions: [closed("dst", "2026-03-08T03:00:00.000Z", "2026-03-08T07:30:00.000Z")],
  });
  const report = buildWorkAnalyticsReport(data, window, { now });
  assert.equal(report.dailySeries.find((d) => d.date === "2026-03-07")?.trackedSeconds, 7200);
  assert.equal(report.dailySeries.find((d) => d.date === "2026-03-08")?.trackedSeconds, 9000);
  // Heatmap: Mon Mar 9 2026 is Monday; session touched Sat 22,23 and Sun 0,1,3 local.
  assert.equal(report.timingMatrixMinutes[5]?.[22], 60);
  assert.equal(report.timingMatrixMinutes[6]?.[3], 30);
});

test("allocation breakdowns, blocks adherence, estimates, completions, checkins", () => {
  const window = resolveWorkWindow("30d", "owner", "UTC", NOW);
  const data = baseData({
    sessions: [
      closed("s1", "2026-06-14T09:00:00.000Z", "2026-06-14T10:00:00.000Z", { taskId: "t1", workBlockId: "b1" }),
      closed("s2", "2026-06-15T09:00:00.000Z", "2026-06-15T09:30:00.000Z", { taskId: "t2" }),
    ],
    tasks: [
      { id: "t1", title: "One", projectId: "p1", goalId: "g1", estimateMinutes: 30, status: "done", blockedReason: null, dueDate: "2026-06-14", createdAtIso: "2026-06-01T08:00:00.000Z", archivedAtIso: null },
      { id: "t2", title: "Two", projectId: "p1", goalId: null, estimateMinutes: 60, status: "blocked", blockedReason: "waiting", dueDate: "2026-06-10", createdAtIso: "2026-06-02T08:00:00.000Z", archivedAtIso: null },
    ],
    statusEvents: [
      { taskId: "t1", toStatus: "done", occurredAtIso: "2026-06-14T10:00:00.000Z" },
      { taskId: "t2", toStatus: "completed", occurredAtIso: "2026-06-16T10:00:00.000Z" }, // outside window (June 16 local? window ends Jun 16 00:00Z) -> excluded
    ],
    workBlocks: [
      { id: "b1", localDate: "2026-06-14", kind: "core", status: "completed", budgetMinutes: 90 },
      { id: "b2", localDate: "2026-06-15", kind: "core", status: "skipped", budgetMinutes: 60 },
      { id: "b3", localDate: "2026-06-15", kind: "core", status: "planned", budgetMinutes: 30 },
      { id: "b4", localDate: "2026-06-15", kind: "break", status: "completed", budgetMinutes: 15 },
    ],
    checkins: [
      { localDate: "2026-06-14", overtimeMinutes: 45, overtimeReason: "deadline", personalMinutes: 20 },
      { localDate: "2026-06-15", overtimeMinutes: 15, overtimeReason: "deadline", personalMinutes: 40 },
    ],
    projects: [{ id: "p1", label: "Alpha", areaId: "a1" }],
    goals: [{ id: "g1", label: "Ship" }],
    areas: [{ id: "a1", label: "Work" }],
  });
  const report = buildWorkAnalyticsReport(data, window, { now: NOW });

  assert.equal(report.allocation.projects[0]?.label, "Alpha");
  assert.equal(report.allocation.projects[0]?.trackedSeconds, 5400);
  assert.equal(report.allocation.projects[0]?.sharePercent, 100);
  assert.equal(report.allocation.areas[0]?.label, "Work");
  assert.equal(report.allocation.goals[0]?.trackedSeconds, 3600);

  assert.equal(report.planVsReality.coreBlocks.total, 3);
  assert.equal(report.planVsReality.coreBlocks.completed, 1);
  assert.equal(report.planVsReality.coreBlocks.skipped, 1);
  assert.equal(report.planVsReality.coreBlocks.budgetMinutes, 180);
  assert.equal(report.planVsReality.coreBlocks.actualTrackedMinutes, 60);
  assert.equal(report.planVsReality.estimateAccuracy.estimatedTaskCount, 2);
  assert.equal(report.planVsReality.estimateAccuracy.estimateMinutes, 90);

  assert.equal(report.throughput.tasksCompleted, 1);
  assert.equal(report.throughput.tasksCreated, 2);
  assert.equal(report.throughput.onTimeCompletions, 1);
  assert.equal(report.throughput.onTimeRatePercent, 100);
  assert.equal(report.throughput.blockedTaskCount, 1);
  assert.equal(report.throughput.checkins.count, 2);
  assert.equal(report.throughput.checkins.totalOvertimeMinutes, 60);
  assert.equal(report.throughput.checkins.overtimeReasonCounts[0]?.reason, "deadline");
  assert.equal(report.throughput.checkins.averagePersonalMinutes, 30);
});

test("completion counts include deleted-task (taskId null) events alongside named tasks", () => {
  const window = resolveWorkWindow("30d", "owner", "UTC", NOW);
  const data = baseData({
    tasks: [
      { id: "t1", title: "One", projectId: null, goalId: null, estimateMinutes: null, status: "done", blockedReason: null, dueDate: null, createdAtIso: "2026-06-01T08:00:00.000Z", archivedAtIso: null },
    ],
    statusEvents: [
      { taskId: "t1", toStatus: "done", occurredAtIso: "2026-06-14T10:00:00.000Z" },
      { taskId: null, toStatus: "completed", occurredAtIso: "2026-06-14T11:00:00.000Z" },
      { taskId: "t1", toStatus: "done", occurredAtIso: "2026-06-14T12:00:00.000Z" }, // duplicate task event dedupes
    ],
  });
  const report = buildWorkAnalyticsReport(data, window, { now: NOW });
  // 1 distinct named task + 1 null-task (deleted) completion = 2.
  assert.equal(report.throughput.tasksCompleted, 2);
});

test("blocked count excludes done, canceled, and archived tasks", () => {
  const window = resolveWorkWindow("30d", "owner", "UTC", NOW);
  const task = (id: string, status: string, archivedAtIso: string | null) => ({
    id, title: id, projectId: null, goalId: null, estimateMinutes: null,
    status, blockedReason: "stuck", dueDate: null,
    createdAtIso: "2026-06-01T08:00:00.000Z", archivedAtIso,
  });
  const data = baseData({
    tasks: [
      task("open-blocked", "todo", null),
      task("done-blocked", "done", null),
      task("completed-blocked", "completed", null),
      task("canceled-blocked", "canceled", null),
      task("archived-blocked", "todo", "2026-06-10T00:00:00.000Z"),
    ],
  });
  const report = buildWorkAnalyticsReport(data, window, { now: NOW });
  assert.equal(report.throughput.blockedTaskCount, 1);
});

test("work-target pace reuses personal operations targets", () => {
  const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
  const targets = Object.fromEntries(days.map((d) => [d, { work: 60, jobSearch: 0 }])) as typeof DEFAULT_PERSONAL_OPERATIONS.targets;
  const schedule = { ...DEFAULT_PERSONAL_OPERATIONS, targets };
  const window = resolveWorkWindow("7d", "owner", "UTC", NOW);
  const report = buildWorkAnalyticsReport(baseData(), window, { now: NOW, personalOperations: schedule });
  assert.equal(report.focus.targetSecondsElapsed, 7 * 3600);
  assert.equal(report.focus.targetPacePercent, 0);
  assert.equal(report.dailySeries[0]?.targetSeconds, 3600);
});

test("performance budget: 5000 sessions single-pass", () => {
  const window = resolveWorkWindow("30d", "owner", "UTC", NOW);
  const sessions: WorkSessionRow[] = [];
  for (let i = 0; i < 5000; i += 1) {
    const day = 1 + (i % 14);
    const hour = i % 12;
    const start = new Date(Date.UTC(2026, 5, day, hour, 0, 0));
    const end = new Date(start.getTime() + 10 * 60000);
    sessions.push(closed(`s${i}`, start.toISOString(), end.toISOString(), { taskId: `t${i % 25}` }));
  }
  const started = process.hrtime.bigint();
  const report = buildWorkAnalyticsReport(baseData({ sessions }), window, { now: NOW });
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(report.focus.sessionCount, 5000);
  assert.ok(elapsedMs < 2000, `5000 sessions took ${elapsedMs.toFixed(1)}ms (budget 2000ms)`);

  // With personalOperations supplied, weekday-target resolution must stay
  // O(1) in the schedule (no redundant O(N) session rescan).
  const startedWithTargets = process.hrtime.bigint();
  const withTargets = buildWorkAnalyticsReport(baseData({ sessions }), window, {
    now: NOW,
    personalOperations: DEFAULT_PERSONAL_OPERATIONS,
  });
  const elapsedWithTargetsMs = Number(process.hrtime.bigint() - startedWithTargets) / 1e6;
  assert.equal(withTargets.focus.sessionCount, 5000);
  assert.ok(
    elapsedWithTargetsMs < 2000,
    `5000 sessions with targets took ${elapsedWithTargetsMs.toFixed(1)}ms (budget 2000ms)`,
  );
});


test("week drilldown includes all seven local days and excludes adjacent days", () => {
  const window = resolveWorkWindow("30d", "owner", "UTC", NOW);
  const sessions = Array.from({ length: 9 }, (_, i) => {
    const day = String(i + 7).padStart(2, "0");
    return closed(day, `2026-06-${day}T09:00:00.000Z`, `2026-06-${day}T10:00:00.000Z`);
  });
  const result = filterWorkDrilldownRows(baseData({ sessions }), window, {
    window: workWindowQuery(window, NOW.toISOString()), drilldown: { kind: "week", weekStart: "2026-06-08" }, limit: 50,
  });
  assert.deepEqual(result.rows.map((row) => row.id), ["14", "13", "12", "11", "10", "09", "08"]);
});

test("custom range resolves bounded inclusive window with equal-length previous window (DST-safe)", () => {
  const window = resolveWorkWindow("custom", "owner", "America/New_York", NOW, { from: "2026-03-07", to: "2026-03-09" });
  assert.equal(window.range, "custom");
  assert.equal(window.startDate, "2026-03-07");
  assert.equal(window.endDateExclusive, "2026-03-10");
  assert.equal(window.dayCount, 3);
  assert.equal(window.previousStartDate, "2026-03-04");
  assert.equal(window.previousEndDateExclusive, "2026-03-07");
  // Mar 7 2026 is EST (UTC-5); Mar 9 is EDT (UTC-4) after spring-forward.
  assert.equal(window.startUtcIso, "2026-03-07T05:00:00.000Z");
  assert.equal(window.endUtcIso, "2026-03-10T04:00:00.000Z");
  const query = workWindowQuery(window, NOW.toISOString(), { includeCheckins: false });
  assert.equal(query.from, "2026-03-07");
  assert.equal(query.to, "2026-03-09");
  assert.equal(query.includeCheckins, false);
});

test("custom range validation rejects incomplete, reversed, unreal and >366-day spans", async () => {
  assert.deepEqual(validateCustomDateRange(undefined, undefined), { ok: true, range: null, dayCount: 0 });
  assert.equal(validateCustomDateRange("2026-01-01", undefined).ok, false);
  assert.equal(validateCustomDateRange(undefined, "2026-01-01").ok, false);
  assert.equal(validateCustomDateRange("2026-02-30", "2026-03-01").ok, false);
  assert.equal(validateCustomDateRange("2026-03-02", "2026-03-01").ok, false);
  assert.equal(validateCustomDateRange("2025-01-01", "2026-01-02").ok, false); // 367 days
  const exactly366 = validateCustomDateRange("2025-01-01", "2026-01-01");
  assert.equal(exactly366.ok, true);

  const actor = createAuthenticatedActor("actor");
  const repository = {
    async listWorkAnalyticsData() { return { ok: true as const, value: baseData() }; },
    async listWorkDrilldownSlice() { throw new Error("unexpected drilldown"); },
  };
  const timeContext = {
    async getTimezone() { return { ok: true as const, value: "UTC" }; },
    async setTimezone() { throw new Error("unexpected timezone write"); },
  };
  for (const input of [
    { from: "2026-06-01" },
    { from: "2026-06-10", to: "2026-06-01" },
    { from: "2026-02-30", to: "2026-03-01" },
    { from: "2025-01-01", to: "2026-02-04" },
    { range: "custom" as const },
  ]) {
    const result = await loadWorkAnalyticsReport(repository, timeContext, actor, { ...input, now: NOW });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "validation");
  }
});

test("loader applies custom bounds so period-over-period deltas use the equal previous window", async () => {
  const actor = createAuthenticatedActor("actor");
  const data = baseData({
    sessions: [
      closed("current", "2026-06-03T09:00:00.000Z", "2026-06-03T10:00:00.000Z"),
      closed("previous", "2026-05-27T09:00:00.000Z", "2026-05-27T09:30:00.000Z"),
      closed("outside", "2026-06-20T09:00:00.000Z", "2026-06-20T10:00:00.000Z"),
    ],
  });
  const result = await loadWorkAnalyticsReport({
    async listWorkAnalyticsData() { return { ok: true as const, value: data }; },
    async listWorkDrilldownSlice() { throw new Error("unexpected drilldown"); },
  }, {
    async getTimezone() { return { ok: true as const, value: "UTC" }; },
    async setTimezone() { throw new Error("unexpected timezone write"); },
  }, actor, { from: "2026-06-01", to: "2026-06-07", now: NOW });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.data.range, "custom");
    assert.equal(result.data.focus.totalTrackedSeconds, 3600);
    assert.equal(result.data.focus.previousTotalTrackedSeconds, 1800);
    assert.equal(result.data.window.dayCount, 7);
    assert.equal(result.data.previousWindow.startDate, "2026-05-25");
    assert.equal(result.data.previousWindow.endDateExclusive, "2026-06-01");
  }
});
