import type { MobileTaskListItem } from "@ega/contracts/mobile";

import { groupActiveTasks } from "../tasks/grouping";

export type WidgetTaskItem = {
  id: string;
  title: string;
  overdue: boolean;
  priority: string;
  projectName: string | null;
};

export type WidgetActiveTimer = {
  sessionId: string;
  taskTitle: string;
  startedAtMs: number;
};

export type WidgetSnapshot = {
  version: 1;
  signedIn: true;
  todayIso: string;
  overdueCount: number;
  todayCount: number;
  queuedCount: number;
  activeTimer: WidgetActiveTimer | null;
  tasks: WidgetTaskItem[];
};

export type WidgetActiveSession = {
  sessionId: string;
  taskTitle: string;
  startedAt: string;
} | null;

const MAX_WIDGET_TASKS = 4;

/**
 * Pure snapshot for the home-screen widget. Reuses the Tasks screen grouping
 * so "overdue" and "today" mean exactly the same thing on both surfaces.
 * Display-only: it carries no tokens and no write authority.
 */
export function buildWidgetSnapshot({
  tasks,
  activeSession,
  queuedCount,
  todayIso,
}: {
  tasks: readonly MobileTaskListItem[];
  activeSession: WidgetActiveSession;
  queuedCount: number;
  todayIso: string;
}): WidgetSnapshot {
  const sections = groupActiveTasks([...tasks], todayIso);
  const overdue = sections.find((section) => section.key === "overdue")?.data ?? [];
  const today = sections.find((section) => section.key === "today")?.data ?? [];

  const widgetTasks: WidgetTaskItem[] = [
    ...overdue.map((task) => toWidgetTask(task, true)),
    ...today.map((task) => toWidgetTask(task, false)),
  ].slice(0, MAX_WIDGET_TASKS);

  let activeTimer: WidgetActiveTimer | null = null;
  if (activeSession) {
    const startedAtMs = Date.parse(activeSession.startedAt);
    if (Number.isFinite(startedAtMs)) {
      activeTimer = {
        sessionId: activeSession.sessionId,
        taskTitle: activeSession.taskTitle,
        startedAtMs,
      };
    }
  }

  return {
    version: 1,
    signedIn: true,
    todayIso,
    overdueCount: overdue.length,
    todayCount: today.length,
    queuedCount: Math.max(0, queuedCount),
    activeTimer,
    tasks: widgetTasks,
  };
}

/** Stable JSON: the builder emits keys in a fixed order, so equality dedupes. */
export function serializeWidgetSnapshot(snapshot: WidgetSnapshot): string {
  return JSON.stringify(snapshot);
}

function toWidgetTask(task: MobileTaskListItem, overdue: boolean): WidgetTaskItem {
  return {
    id: task.id,
    title: task.title,
    overdue,
    priority: task.priority,
    projectName: task.project?.name ?? null,
  };
}
