import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  redirect: (href: string) => {
    throw new Error(`NEXT_REDIRECT:${href}`);
  },
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={typeof href === "string" ? href : "#"} {...rest}>
      {children}
    </a>
  ),
}));

// TimerSyncStatus imports the Server Function; this suite only renders the
// server component tree, so the action is never invoked.
vi.mock("@/lib/timer/reconcile-action", () => ({
  reconcileTimerSurface: async () => ({
    ok: true,
    syncedAt: "2026-11-07T12:00:00.000Z",
    activeSessionId: null,
  }),
}));

import { TimerPageView } from "./TimerPageView";
import type { TimerPageModel } from "../_lib/timer-page-model";

const completedSession = {
  id: "session-1",
  taskId: "task-1",
  taskTitle: "Ship the workspace refinement",
  projectName: "LIFE",
  startedAt: "2026-09-22T15:52:00.000Z",
  endedAt: "2026-09-22T17:55:00.000Z",
  durationSeconds: 3600 + 20 * 60 + 23,
  handoffNote: null,
};

const activeSession = {
  id: "session-open",
  task_id: "task-1",
  started_at: "2026-09-22T15:52:00.000Z",
  tasks: {
    id: "task-1",
    title: "Ship the workspace refinement",
    description: null,
    status: "in_progress",
    priority: "medium",
    goals: null,
    projects: { name: "LIFE", slug: "life" },
  },
};

const weekTotalSeconds = 189 * 3600 + 9 * 60 + 25;
const sevenDayAvgSeconds = 2 * 3600 + 30 * 60;

function buildModel(overrides: Partial<TimerPageModel> = {}): TimerPageModel {
  return {
    actionError: null,
    actionSuccess: null,
    stoppedTaskId: null,
    stoppedSessionId: null,
    ownerUserId: "user-1",
    nowIso: "2026-09-22T12:00:00.000Z",
    todaySessions: [],
    tasks: [
      {
        id: "task-1",
        title: "Ship the workspace refinement",
        status: "in_progress",
        projects: { name: "LIFE", slug: "life" },
      },
    ],
    openSessions: [],
    todayTaskBreakdown: [
      {
        taskId: "task-1",
        taskTitle: "Ship the workspace refinement",
        durationSeconds: 3600 + 20 * 60 + 23,
      },
    ],
    todayTotalDurationSeconds: 11 * 3600,
    weekTotalSeconds,
    sevenDayAvgSeconds,
    historyView: "today",
    weekStartDate: "2026-09-21",
    weekEndDate: "2026-09-27",
    sessionHistory: [completedSession],
    sessionViewTotal: 1,
    sessionHistoryTotal: 1,
    sessionFilters: { project: null },
    sessionProjectOptions: ["LIFE"],
    taskRollups: [],
    taskTotalDurations: { "task-1": weekTotalSeconds },
    taskActiveDayCounts: { "task-1": 4 },
    taskEstimates: {},
    activeSession: null,
    activeHandoffNote: null,
    continueCandidate: null,
    ...overrides,
  } as unknown as TimerPageModel;
}

test("TimerPageView renders totals at minute precision and session rows at second precision", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, />189h 9m</);
  assert.ok(!markup.includes("189h 9m 25s"), "KPI total leaked second precision");
  assert.match(markup, />11h</);
  assert.ok(!markup.includes("11h 0m 0s"), "Today total leaked empty units");
  assert.match(markup, />2h 30m</);
  assert.match(markup, />1h 20m 23s</);
});

test("TimerPageView replaces capped history KPIs with server-side week and daily-average cards", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, />Today total</);
  assert.match(markup, />This Week</);
  assert.match(markup, />7-Day Daily Avg</);
  assert.match(markup, /Current week · server total/);
  assert.match(markup, /Rolling 7 days/);
  assert.doesNotMatch(markup, /All loaded sessions/);
  assert.doesNotMatch(markup, /completed sessions?<\/div>/);
  assert.doesNotMatch(markup, /Longest session/);
  assert.doesNotMatch(markup, /Single session/);
});

test("TimerPageView renders the dense recent-session evidence table", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, /<table class="data-table/);
  assert.match(markup, /id="recent-sessions"/);
  assert.match(markup, />Task</);
  assert.match(markup, />Project</);
  assert.match(markup, />Date \/ Time</);
  assert.match(markup, />Duration</);
  assert.match(markup, />Actions</);
  assert.match(markup, /Ship the workspace refinement/);
  assert.match(markup, /LIFE/);
  assert.match(markup, /Sep 22/);
  assert.match(markup, /3:52 PM – 5:55 PM/);
  assert.match(markup, /Switch between today, this week and per-task rollups/);
});

test("TimerPageView keeps the desktop table outside a scroll container so its header sticks to the page", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  // `.data-table thead th` is `position: sticky; top: 0`, and sticky binds to the
  // nearest scrollport. An unconditional `overflow-x-auto` wrapper would become
  // that scrollport and trap the header, so the wrapper is container-gated: it
  // only scrolls below the table's 50rem minimum width.
  assert.match(markup, /class="@container"><div class="@max-\[800px\]:overflow-x-auto">/);
  assert.ok(
    !markup.includes('class="overflow-x-auto"'),
    "an unconditional overflow wrapper would capture the sticky header",
  );
  // jsdom performs no layout, so this asserts the structural precondition only.
  // The pinning itself was reproduced in Chromium during review.
});

test("TimerPageView renders one sticky header with calendar-day subtotal dividers", () => {
  const olderSession = {
    ...completedSession,
    id: "session-2",
    startedAt: "2026-09-21T10:00:00.000Z",
    endedAt: "2026-09-21T10:30:00.000Z",
    durationSeconds: 30 * 60,
  };
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        sessionHistory: [completedSession, olderSession],
        sessionViewTotal: 2,
        sessionHistoryTotal: 2,
      })}
    />,
  );
  const text = markup.replace(/<!-- -->/g, "");

  assert.equal((markup.match(/<thead/g) ?? []).length, 1, "exactly one sticky table header");
  assert.equal((markup.match(/data-session-day-divider=/g) ?? []).length, 2);
  assert.match(markup, /data-session-day-divider="2026-09-22"/);
  assert.match(markup, /data-session-day-divider="2026-09-21"/);
  assert.match(text, /Sep 22 · 1h 20m/);
  assert.match(text, /Sep 21 · 30m/);
});

test("TimerPageView groups session days in the owner timezone, not UTC", () => {
  const lateEveningInLosAngeles = {
    ...completedSession,
    id: "session-la",
    startedAt: "2026-09-22T02:00:00.000Z",
    endedAt: "2026-09-22T03:00:00.000Z",
    durationSeconds: 3600,
  };
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        timezone: "America/Los_Angeles",
        sessionHistory: [completedSession, lateEveningInLosAngeles],
        sessionViewTotal: 2,
        sessionHistoryTotal: 2,
      })}
    />,
  );

  // 02:00Z is still Sep 21 in Los Angeles; UTC grouping would put both rows on Sep 22.
  assert.equal((markup.match(/data-session-day-divider=/g) ?? []).length, 2);
  assert.match(markup, /data-session-day-divider="2026-09-22"/);
  assert.match(markup, /data-session-day-divider="2026-09-21"/);
});

test("TimerPageView renders every loaded history row instead of slicing per group", () => {
  const rows = Array.from({ length: 25 }, (_, index) => ({
    ...completedSession,
    id: `row-${index}`,
  }));
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        sessionHistory: rows,
        sessionHistoryTotal: rows.length,
      })}
    />,
  );

  assert.equal((markup.match(/id="session-row-/g) ?? []).length, 25);
});

test("TimerPageView renders the history switcher and project filter above the table", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, /data-testid="timer-history-switcher"/);
  assert.match(markup, /aria-label="Session history view"/);
  assert.match(markup, /href="\/timer\?history=today#recent-sessions"/);
  assert.match(markup, /href="\/timer\?history=week#recent-sessions"/);
  assert.match(markup, /href="\/timer\?history=by_task#recent-sessions"/);
  assert.match(markup, /data-testid="timer-session-filters"/);
  assert.match(markup, /name="project"/);
  assert.match(markup, /name="history" value="today"/);
  assert.match(markup, /All projects/);
  assert.doesNotMatch(markup, /name="range"/, "the view now owns the window");
});

test("TimerPageView lists untracked work-hour gaps under Today's focus with prefilled Add dialogs", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        timezone: "UTC",
        nowIso: "2026-12-22T10:30:00.000Z",
        todaySessions: [],
      })}
    />,
  );

  const focusIndex = markup.search(/Today(?:&#x27;|')s focus/);
  const untrackedIndex = markup.indexOf("Untracked today");
  const recentIndex = markup.indexOf("Recent sessions");
  assert.ok(focusIndex > -1 && untrackedIndex > focusIndex && recentIndex > untrackedIndex);
  assert.match(markup, /9:00 AM – 10:30 AM/);
  assert.match(markup, />1h 30m</);
  assert.match(markup, /aria-label="Add untracked time 9:00 AM – 10:30 AM"/);
  // Closed dialogs do not render their inputs until opened.
  assert.ok(!markup.includes('name="startTime"'));
});

test("TimerPageView shows a positive message when today's work hours are fully covered", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        timezone: "UTC",
        nowIso: "2026-12-22T10:30:00.000Z",
        todaySessions: [
          {
            startedAt: "2026-12-22T09:00:00.000Z",
            endedAt: null,
          },
        ],
      })}
    />,
  );

  assert.match(markup, /Untracked today/);
  assert.match(markup, /No untracked time in today(?:&#x27;|')s work hours\./);
  assert.doesNotMatch(markup, /Add untracked time/);
});

test("TimerPageView renders Started earlier choices in the idle start form", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, />Started earlier</);
  assert.match(markup, /name="startedAtOffsetMinutes"/);
  assert.match(markup, />Now</);
  assert.match(markup, />15 min ago</);
  assert.match(markup, />30 min ago</);
  assert.match(markup, />1 hour ago</);
});

test("TimerPageView removes the duplicate idle-card task link", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.ok(!markup.includes("Open tasks"), "the duplicate Open tasks link must not return");
});

test("TimerPageView keeps timing correction behind a compact per-row trigger", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, /aria-label="Edit session timing for Ship the workspace refinement"/);
  assert.match(markup, /title="Edit session timing"/);
  assert.ok(!markup.includes("Correct timing"), "the full per-row button returned");
  // The centered editor dialog is not mounted while closed.
  assert.ok(!markup.includes('name="date"'), "editor fields must not render outside the dialog");
  assert.ok(!markup.includes('name="startTime"'), "editor fields must not render outside the dialog");
  assert.ok(!markup.includes('name="endTime"'), "editor fields must not render outside the dialog");
});

test("TimerPageView gives each recent session explicit resume, edit and delete actions", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, /aria-label="Resume Ship the workspace refinement"/);
  assert.match(markup, /title="Resume this task"/);
  assert.match(markup, /name="taskId" value="task-1"/);
  assert.match(markup, /name="returnTo" value="\/timer"/);
  assert.match(
    markup,
    /aria-label="Edit session timing for Ship the workspace refinement"/,
  );
  assert.match(markup, /aria-label="Delete session for Ship the workspace refinement"/);
  assert.match(markup, /title="Delete session"/);
  // Deletion is gated, so closed rows never render the destructive form.
  assert.doesNotMatch(markup, /data-testid="delete-session-confirm-session-1"/);
});

test("TimerPageView wires every ▶ trigger to the switch flow and keeps the combobox on start", () => {
  const source = readFileSync(
    resolve(process.cwd(), "src/app/(workspace)/timer/_components/TimerPageView.tsx"),
    "utf8",
  );

  assert.match(source, /switchTimerAction/);
  assert.match(source, /deleteTimerSessionAction/);
  // Ready to track, Today's focus and Recent sessions all switch.
  assert.ok(
    (source.match(/action=\{switchTimerAction\}/g) ?? []).length >= 3,
    "the one-click ▶ paths must use the switch action",
  );
  // The idle combobox keeps the conservative start path.
  assert.match(source, /action=\{startTimerAction\}/);
});

test("TimerPageView makes a Today's focus row restartable in one click", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, /aria-label="Track Ship the workspace refinement again"/);
  assert.match(markup, /title="Track Ship the workspace refinement again"/);
});

test("TimerPageView hides the Today's focus restart for the already-active task", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        openSessions: [activeSession],
        activeSession,
      })}
    />,
  );

  assert.doesNotMatch(markup, /aria-label="Track Ship the workspace refinement again"/);
});

test("TimerPageView wires the session editor to the update action and passes row context", () => {
  const source = readFileSync(
    resolve(process.cwd(), "src/app/(workspace)/timer/_components/TimerPageView.tsx"),
    "utf8",
  );

  assert.match(source, /action=\{updateSessionTimingAction\}/);
  assert.match(source, /taskTitle=\{entry\.taskTitle\}/);
  assert.match(source, /projectName=\{entry\.projectName\}/);
  assert.match(source, /sessionId=\{entry\.id\}/);
  assert.match(source, /startedAt=\{entry\.startedAt\}/);
  assert.match(source, /endedAt=\{entry\.endedAt\}/);
  // Day-grouped blocks stay visible; only the By Task rollup is a disclosure.
  assert.equal((source.match(/<details/g) ?? []).length, 1);
});

test("TimerPageView keeps the idle start-session region as the hero", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, /Start a focus session/);
  assert.match(markup, /Select a task, then start the timer\./);
  assert.match(markup, /text-\[length:var\(--text-page\)\]/);
  assert.match(markup, /name="taskId"/);
  assert.match(markup, /Start session/);

  const source = readFileSync(
    resolve(process.cwd(), "src/app/(workspace)/timer/_components/TimerPageView.tsx"),
    "utf8",
  );
  assert.match(source, /action=\{startTimerAction\}/);
  assert.match(source, /action=\{updateSessionTimingAction\}/);
});

test("TimerPageView surfaces one-click Continue with today and lifetime totals while idle", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        continueCandidate: {
          taskId: "task-1",
          taskTitle: "Ship the workspace refinement",
          projectName: "LIFE",
          todaySeconds: 1800,
          totalSeconds: 95 * 60,
        },
      })}
    />,
  );

  assert.match(markup, /Continue where you left off/);
  assert.match(markup, /aria-label="Continue Ship the workspace refinement"/);
  assert.match(markup, /name="taskId" value="task-1"/);
  assert.match(markup, /Today 30m · Total 1h 35m/);
  // The idle combobox keeps the conservative start path.
  assert.match(markup, /Start session/);
});

test("TimerPageView hides Continue once a session is active", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        openSessions: [activeSession],
        activeSession,
        continueCandidate: {
          taskId: "task-1",
          taskTitle: "Ship the workspace refinement",
          projectName: "LIFE",
          todaySeconds: 1830,
          totalSeconds: 5730,
        },
      })}
    />,
  );

  assert.doesNotMatch(markup, /Continue where you left off/);
  assert.doesNotMatch(markup, /aria-label="Continue Ship the workspace refinement"/);
});

test("TimerPageView pins the task's latest handoff note inside the active card", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        openSessions: [activeSession],
        activeSession,
        activeHandoffNote: "Resume at the session-boundary test.",
      })}
    />,
  );

  assert.match(markup, /Where you left off/);
  assert.match(markup, /Resume at the session-boundary test\./);
});

test("TimerPageView passes the stopped session id to the outcome prompt", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        stoppedTaskId: "task-1",
        stoppedSessionId: "session-stopped",
      })}
    />,
  );

  assert.match(markup, /name="sessionId" value="session-stopped"/);
  assert.match(markup, /name="handoffNote"/);
});

test("TimerPageView replaces the native task select with a labelled combobox island", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.doesNotMatch(markup, /<select[^>]*id="taskId"/);
  assert.doesNotMatch(markup, /<option value="task-1"/);
  assert.match(markup, /role="combobox"/);
  assert.match(markup, /aria-expanded="false"/);
  assert.match(markup, /aria-autocomplete="list"/);
  assert.match(markup, /aria-keyshortcuts="f \/"/);
  assert.match(markup, />Press</);
  assert.match(markup, /aria-controls="[^"]+-listbox"/);
  assert.match(markup, /id="[^"]+-listbox"[^>]*role="listbox"/);

  const inputId = markup.match(/<input[^>]*id="([^"]+)"[^>]*role="combobox"/)?.[1];
  assert.ok(inputId, "the combobox input needs an id for its label");
  assert.match(markup, new RegExp(`<label[^>]*for="${inputId}"`));
});

test("TimerPageView renders the combobox in task creation order with project badges and tracked time", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        tasks: [
          {
            id: "task-1",
            title: "Ship the workspace refinement",
            status: "in_progress",
            projects: { name: "LIFE", slug: "life" },
          },
          {
            id: "task-2",
            title: "Review the timer copy",
            status: "todo",
            projects: { name: "GRID", slug: "grid" },
          },
          {
            id: "task-3",
            title: "Draft release notes",
            status: "todo",
            projects: { name: "OPS", slug: "ops" },
          },
        ],
        sessionHistory: [
          {
            ...completedSession,
            taskId: "task-2",
            taskTitle: "Review the timer copy",
            projectName: "GRID",
          },
        ],
        taskTotalDurations: { "task-1": 5760, "task-2": 600 },
      })}
    />,
  );

  assert.equal((markup.match(/role="option"/g) ?? []).length, 3);
  const firstIndex = markup.indexOf("Ship the workspace refinement");
  const secondIndex = markup.indexOf("Review the timer copy");
  const thirdIndex = markup.indexOf("Draft release notes");
  assert.ok(firstIndex > -1);
  assert.ok(firstIndex < secondIndex);
  assert.ok(secondIndex < thirdIndex);

  assert.match(markup, /status-badge-muted[^>]*>GRID</);
  assert.match(markup, /status-badge-muted[^>]*>LIFE</);
  assert.match(markup, />1h 36m</);
  assert.match(markup, />10m</);
  assert.match(markup, />0m</);
});

test("TimerPageView makes each Ready to track item a one-click start button", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, /Ready to track/);
  assert.match(markup, /aria-label="Start tracking Ship the workspace refinement"/);
  assert.match(markup, /▶/);
  assert.match(markup, /hover:bg-\[var\(--ega-surface-hover\)\]/);
  assert.match(markup, /name="taskId" value="task-1"/);
  assert.match(markup, /name="returnTo" value="\/timer"/);
});

test("TimerPageView gives the start and resolve submits a pending state", () => {
  const source = readFileSync(
    resolve(process.cwd(), "src/app/(workspace)/timer/_components/TimerPageView.tsx"),
    "utf8",
  );
  const comboboxSource = readFileSync(
    resolve(process.cwd(), "src/app/(workspace)/timer/_components/task-combobox.tsx"),
    "utf8",
  );

  assert.match(
    source,
    /import \{ PendingSubmitButton \} from "@\/components\/ui\/pending-submit-button"/,
    "Timer submits should use the shared pending submit primitive",
  );
  // The start button now lives in the combobox island; both submits still use
  // the same primitive and pending copy.
  assert.match(
    comboboxSource,
    /import \{ PendingSubmitButton \} from "@\/components\/ui\/pending-submit-button"/,
  );
  assert.match(comboboxSource, /pendingLabel="Starting…"/);
  assert.match(source, /pendingLabel="Resolving…"/);
});

test("TimerPageView compacts the empty Today's focus state", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        todayTaskBreakdown: [],
        todayTotalDurationSeconds: 0,
        weekTotalSeconds: 0,
        sevenDayAvgSeconds: 0,
        sessionHistory: [],
        sessionHistoryTotal: 0,
      })}
    />,
  );

  assert.match(markup, /No time tracked today/);
  assert.ok(!markup.includes("progress-track"), "empty state kept chart height");
  assert.ok(!markup.includes("workspace-split-grid"), "empty state kept the chart grid");
  assert.match(markup, /No completed sessions yet/);
});

test("TimerPageView shows the active session with canonical date and minute totals", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        openSessions: [activeSession],
        activeSession,
      })}
    />,
  );

  assert.match(markup, /Focus in progress/);
  assert.match(markup, /Started/);
  assert.match(markup, /Sep 22, 3:52 PM/);
  assert.match(markup, />189h 9m</);
});

test("TimerPageView keeps exactly one stop control in the active state", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        openSessions: [activeSession],
        activeSession,
      })}
    />,
  );

  const stopControls = markup.match(/Stop (?:session|timer)/g) ?? [];
  assert.deepEqual(stopControls, ["Stop session"]);
  assert.doesNotMatch(markup, /Stop timer/);
});

test("TimerPageView scopes the active hero effort line to the active task", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        openSessions: [activeSession],
        activeSession,
        taskTotalDurations: { "task-1": 95 * 60 + 30 },
        taskActiveDayCounts: { "task-1": 4 },
        todayTaskBreakdown: [
          { taskId: "task-1", taskTitle: "Ship the workspace refinement", durationSeconds: 35 * 60 },
        ],
      })}
    />,
  );

  assert.match(markup, /data-testid="active-task-effort"/);
  assert.match(markup, /35m today/);
  assert.match(markup, /1h 36m total/);
  assert.match(markup, /4 days/);
  assert.equal(
    (markup.match(/>Tracked total</g) ?? []).length,
    0,
    "the removed global tracked-total card must not return",
  );
  assert.match(markup, />189h 9m</);
});

test("TimerPageView never relabels week tracked time as task-scoped", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        openSessions: [activeSession],
        activeSession,
        taskTotalDurations: {},
      })}
    />,
  );

  assert.doesNotMatch(markup, /data-testid="active-task-effort"/);
  assert.equal((markup.match(/>Tracked total</g) ?? []).length, 0);
  assert.match(markup, />189h 9m</);
});

test("TimerPageView renders a single live elapsed representation in the active hero", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        openSessions: [activeSession],
        activeSession,
      })}
    />,
  );

  assert.match(markup, /Elapsed/);
  assert.doesNotMatch(markup, / elapsed/);
});

test("TimerPageView names distinct tasks tracked today without implementation language", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        todayTaskBreakdown: [
          { taskId: "task-1", taskTitle: "Ship the workspace refinement", durationSeconds: 1800 },
          { taskId: "task-2", taskTitle: "Review the timer copy", durationSeconds: 600 },
        ],
        todayTotalDurationSeconds: 2400,
      })}
    />,
  );

  assert.match(markup, /2 tasks tracked today/);
  assert.doesNotMatch(markup, /bucket/i);
});

test("TimerPageView renders positive sub-minute work inline as <1m with its percent", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        todayTaskBreakdown: [
          { taskId: "task-1", taskTitle: "Finish EGA MCP V1", durationSeconds: 18 },
        ],
        todayTotalDurationSeconds: 3600,
      })}
    />,
  );
  const text = markup.replace(/<!-- -->/g, "");

  assert.match(text, /Finish EGA MCP V1/);
  assert.match(text, /&lt;1m today/);
  assert.match(text, /0\.5%/);
  assert.ok(!markup.includes(">0m<"), "positive sub-minute work rendered as 0m");
});

test("TimerPageView color-matches each Today's focus bar to its row and drops the duplicate legend", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        todayTaskBreakdown: [
          { taskId: "task-1", taskTitle: "Ship the workspace refinement", durationSeconds: 1800 },
          { taskId: "task-2", taskTitle: "Review the timer copy", durationSeconds: 600 },
        ],
        todayTotalDurationSeconds: 2400,
      })}
    />,
  );
  const text = markup.replace(/<!-- -->/g, "");
  const focusStart = text.search(/Today(?:&#x27;|')s focus/);
  const focusSection = text.slice(focusStart, text.indexOf("Recent sessions"));

  // Each task renders exactly once in the section: the row owns the label,
  // duration, and percent, so there is no duplicate legend list. The compact
  // ▶ control names its task through aria-label/title, which is not a visible
  // duplicate.
  assert.equal(
    (focusSection.match(/>Ship the workspace refinement</g) ?? []).length,
    1,
    "the task title must not be duplicated by a legend",
  );
  assert.equal((focusSection.match(/>Review the timer copy</g) ?? []).length, 1);
  assert.match(focusSection, /30m today/);
  assert.match(focusSection, /10m today/);
  assert.match(focusSection, />75%</);
  assert.match(focusSection, />25%</);

  // The row dot and its bar share the rotating distribution color.
  assert.equal(
    (focusSection.match(/background:var\(--ega-data-blue\)/g) ?? []).length,
    2,
    "first row dot and bar should both use the blue distribution color",
  );
  assert.equal(
    (focusSection.match(/background:var\(--ega-data-orange\)/g) ?? []).length,
    2,
    "second row dot and bar should both use the orange distribution color",
  );
  assert.ok(
    !focusSection.includes("var(--ega-data-purple)"),
    "only two tasks should consume two distribution colors",
  );
});

test("TimerPageView uses the idle hero width for task metadata", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);

  assert.match(markup, /Ready to track/);
  assert.match(markup, /1 open task available/);
  assert.match(markup, /lg:grid-cols-\[minmax\(0,1fr\)_18rem\]/);
  assert.doesNotMatch(markup, /max-w-xl/, "the selector must not leave half the hero unused");
});

test("TimerPageView defaults the history switcher to Today", () => {
  const markup = renderToStaticMarkup(<TimerPageView model={buildModel()} />);
  const todayLink = markup.match(/<a[^>]*href="\/timer\?history=today#recent-sessions"[^>]*>/)?.[0];

  assert.ok(todayLink);
  assert.match(todayLink!, /aria-current="page"/);
  assert.match(todayLink!, /filter-pill-active/);
});

test("TimerPageView groups This Week by day with daily subtotals", () => {
  const mondaySession = {
    ...completedSession,
    id: "session-mon",
    startedAt: "2026-09-21T09:00:00.000Z",
    endedAt: "2026-09-21T10:00:00.000Z",
    durationSeconds: 3600,
    handoffNote: null,
  };
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        historyView: "week",
        sessionHistory: [completedSession, mondaySession],
        sessionViewTotal: 2,
      })}
    />,
  );
  const text = markup.replace(/<!-- -->/g, "");

  assert.match(markup, /Week of Sep 21 – Sep 27/);
  assert.equal((markup.match(/data-session-day-divider=/g) ?? []).length, 2);
  assert.match(text, /Sep 22 · 1h 20m/);
  assert.match(text, /Sep 21 · 1h/);
});

test("TimerPageView renders By Task rollups with totals, counts, day span and blocks", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        historyView: "by_task",
        taskRollups: [
          {
            taskId: "task-1",
            taskTitle: "Ship the workspace refinement",
            projectName: "LIFE",
            totalSeconds: 8 * 3600,
            sessionCount: 3,
            dayCount: 4,
            firstDate: "2026-09-18",
            lastDate: "2026-09-22",
            latestHandoffNote: "Resume at the session-boundary test.",
            rows: [
              { ...completedSession, id: "rollup-a" },
              { ...completedSession, id: "rollup-b" },
            ],
          },
        ],
        sessionViewTotal: 2,
      })}
    />,
  );

  assert.match(markup, /data-testid="timer-task-rollups"/);
  assert.match(markup, /<details/);
  assert.match(markup, /<summary/);
  assert.match(markup, /8h/);
  assert.match(markup, /3 sessions/);
  assert.match(markup, /4 days/);
  assert.match(markup, /Sep 18 – Sep 22/);
  assert.match(markup, /Latest note/);
  assert.match(markup, /Resume at the session-boundary test\./);
  // Individual blocks are inspectable inside the disclosure.
  assert.equal((markup.match(/id="(?:session|rollup)-/g) ?? []).length, 0);
  assert.match(markup, /Sep 22 · 3:52 PM – 5:55 PM/);
});

test("TimerPageView carries the project filter through the view switcher", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView model={buildModel({ sessionFilters: { project: "LIFE" } })} />,
  );

  assert.match(markup, /href="\/timer\?history=today&amp;project=LIFE#recent-sessions"/);
  assert.match(markup, /href="\/timer\?history=week&amp;project=LIFE#recent-sessions"/);
  assert.match(markup, /href="\/timer\?history=by_task&amp;project=LIFE#recent-sessions"/);
  assert.match(markup, /name="history" value="today"/);
  assert.match(markup, /Project filter: LIFE · applied to every view/);
});

test("TimerPageView shows an estimate bar only when the task has an estimate, capped at 100%", () => {
  const withEstimate = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        openSessions: [activeSession],
        activeSession,
        todayTaskBreakdown: [],
        taskTotalDurations: { "task-1": 40 * 3600 },
        taskActiveDayCounts: { "task-1": 9 },
        taskEstimates: { "task-1": 30 * 60 },
      })}
    />,
  );
  const withoutEstimate = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        openSessions: [activeSession],
        activeSession,
        todayTaskBreakdown: [],
        taskTotalDurations: { "task-1": 40 * 3600 },
        taskActiveDayCounts: { "task-1": 9 },
        taskEstimates: {},
      })}
    />,
  );

  assert.match(withEstimate, /40h \/ 30h estimate/);
  assert.match(withEstimate, /width:100%/);
  assert.doesNotMatch(withoutEstimate, /estimate/);
  assert.equal(
    (withoutEstimate.match(/progress-fill/g) ?? []).length,
    0,
    "no estimate means no effort ratio bar",
  );
});

test("Today's focus rows show today, lifetime and active days, with the estimate ratio", () => {
  const markup = renderToStaticMarkup(
    <TimerPageView
      model={buildModel({
        taskTotalDurations: { "task-1": 21 * 3600 + 53 * 60 },
        taskActiveDayCounts: { "task-1": 4 },
        taskEstimates: { "task-1": 30 * 60 },
      })}
    />,
  );
  const text = markup.replace(/<!-- -->/g, "");

  assert.match(text, /1h 20m today · 21h 53m total · 4 days/);
  assert.match(text, /21h 53m \/ 30h estimate/);
});
