import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { TodayPlannerTask } from "@/lib/services/today-planner-service";

import { TodayNowPanel } from "./today-cockpit-panels";

function task(overrides: Partial<TodayPlannerTask> & { id: string }): TodayPlannerTask {
  const { id, ...rest } = overrides;
  return {
    id,
    title: `Task ${id}`,
    description: null,
    blockedReason: null,
    status: "todo",
    priority: "medium",
    dueDate: null,
    estimateMinutes: null,
    scheduledStartAt: null,
    scheduledEndAt: null,
    focusRank: null,
    plannedForDate: "2026-09-14",
    updatedAt: "2026-09-14T09:00:00.000Z",
    completedAt: null,
    projectName: "EGA House",
    projectSlug: "ega-house",
    goalTitle: null,
    hasActiveTimer: false,
    isDueToday: false,
    isPlannedForToday: true,
    dueBucket: "none",
    ...rest,
  };
}

const baseProps = {
  ownerId: "owner",
  returnTo: "/today",
  activeTimer: null,
  timerUnavailable: false,
};

function focusTask(id: string) {
  return { ...task({ id, title: "Focus work" }), completed: false };
}

test("Now renders the focus task once and keeps the remaining queue in rank order", () => {
  const focused = focusTask("focus");
  const markup = renderToStaticMarkup(
    <TodayNowPanel {...baseProps} task={focused} tasks={[
      focused,
      task({ id: "first", title: "First queued" }),
      task({ id: "second", title: "Second queued" }),
    ]} />,
  );
  assert.match(markup, /data-testid="today-now"/);
  assert.match(markup, /Ready to start/);
  assert.equal((markup.match(/Focus work/g) ?? []).length, 1);
  assert.ok(markup.indexOf("First queued") < markup.indexOf("Second queued"));
  assert.match(markup, /href="\/today\?task=first"/);
  assert.match(markup, /href="\/today\?task=second"/);
  assert.match(markup, /aria-keyshortcuts="Space"[^>]*>Start timer/);
  assert.match(markup, /name="taskId" value="first"[^>]*>.*aria-keyshortcuts="S"[^>]*>Switch task/);
  assert.match(markup, /data-testid="today-focus-queue-count"[^>]*>2</);
  assert.equal((markup.match(/<li/g) ?? []).length, 2);
});

test("Now keeps one timer control and reports an empty queue when the focus task is the only candidate", () => {
  const focused = focusTask("focus");
  const markup = renderToStaticMarkup(
    <TodayNowPanel {...baseProps} task={focused} tasks={[focused]} />,
  );
  assert.match(markup, /Queue is empty/);
  assert.match(markup, /data-testid="today-focus-queue-count"[^>]*>0</);
  assert.equal((markup.match(/<li/g) ?? []).length, 0);
  assert.match(markup, /name="taskId" value="focus"/);
  assert.match(markup, /name="returnTo" value="\/today"/);
  assert.match(markup, /Start timer/);
  assert.doesNotMatch(markup, /Switch task/);
});

test("Now renders a live clock, the exact stop session, and completion for the running task", () => {
  const focused = focusTask("running");
  const markup = renderToStaticMarkup(
    <TodayNowPanel {...baseProps} task={focused} tasks={[focused, task({ id: "next" })]}
      activeTimer={{ sessionId: "session-1", startedAt: "2026-09-14T09:00:00Z" }} />,
  );
  assert.match(markup, /Timer running/);
  assert.match(markup, /Elapsed/);
  assert.match(markup, /name="sessionId" value="session-1"/);
  assert.match(markup, /aria-keyshortcuts="Space"[^>]*>Stop timer/);
  assert.match(markup, /name="taskId" value="running"[^>]*>.*>Done</);
  assert.match(markup, /Switch task/);
  assert.doesNotMatch(markup, /Start timer/);
});

test("Now keeps a visible queue when focus is empty and suppresses timer controls when unavailable", () => {
  const markup = renderToStaticMarkup(
    <TodayNowPanel {...baseProps} task={null} tasks={[task({ id: "first" })]} timerUnavailable />,
  );
  assert.match(markup, /No actionable task ready/);
  assert.match(markup, /Task first/);
  assert.match(markup, /Timer unavailable/);
  assert.match(markup, /data-testid="today-focus-queue-count"[^>]*>1</);
  assert.doesNotMatch(markup, /aria-keyshortcuts|>Start</);
});

test("queue rows label running and completed tasks without offering to start them", () => {
  const markup = renderToStaticMarkup(
    <TodayNowPanel {...baseProps} task={null} tasks={[
      task({ id: "running", hasActiveTimer: true, status: "in_progress" }),
      task({ id: "completed", status: "done" }),
    ]} />,
  );
  assert.match(markup, /data-testid="today-focus-queue-count"[^>]*>2</);
  assert.match(markup, />Running</);
  assert.match(markup, />Done</);
  assert.doesNotMatch(markup, />Start</);
});
