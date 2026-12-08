import type { MobileTaskListItem } from "@ega/contracts/mobile";

export type TaskSectionKey = "overdue" | "today" | "upcoming" | "no-date";
export type TaskSectionTone = "urgent" | "accent" | "muted";

export type TaskSection = {
  key: TaskSectionKey;
  title: string;
  tone: TaskSectionTone;
  data: MobileTaskListItem[];
};

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function pad2(value: number): string {
  return value.toString().padStart(2, "0");
}

/** Parse the calendar part of an ISO date as a local date, never UTC. */
function parseLocalIsoDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function toLocalIso(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Local calendar date as `YYYY-MM-DD`.
 *
 * Deliberately not `toISOString().slice(0, 10)`: that converts to UTC and
 * shifts the day in UTC+1 / UTC-x timezones.
 */
export function getLocalTodayIso(now = new Date()): string {
  return toLocalIso(now);
}

/** Add whole calendar days to an ISO date without UTC drift. */
export function addDaysIso(baseIso: string, days: number): string {
  const base = parseLocalIsoDate(baseIso);
  if (!base) return baseIso;
  base.setDate(base.getDate() + days);
  return toLocalIso(base);
}

/** The next Monday strictly after `todayIso` (7 days later when today is Monday). */
export function getNextMondayIso(todayIso: string): string {
  const today = parseLocalIsoDate(todayIso);
  if (!today) return todayIso;
  const delta = (1 - today.getDay() + 7) % 7 || 7;
  return addDaysIso(todayIso, delta);
}

/** `Today`, `Tomorrow`, `Yesterday`, or `Dec 8` (with year when it differs). */
export function formatShortDate(dueDateIso: string, todayIso: string): string {
  const dueIso = dueDateIso.slice(0, 10);
  if (dueIso === todayIso) return "Today";
  if (dueIso === addDaysIso(todayIso, 1)) return "Tomorrow";
  if (dueIso === addDaysIso(todayIso, -1)) return "Yesterday";

  const due = parseLocalIsoDate(dueIso);
  const today = parseLocalIsoDate(todayIso);
  if (!due) return dueDateIso;
  const short = `${MONTHS[due.getMonth()]} ${due.getDate()}`;
  return today && due.getFullYear() !== today.getFullYear()
    ? `${short}, ${due.getFullYear()}`
    : short;
}

function byDueDateAscending(a: MobileTaskListItem, b: MobileTaskListItem): number {
  return (a.dueDate ?? "").localeCompare(b.dueDate ?? "");
}

/**
 * A task waiting for a decision: open work with neither a due date nor a
 * Today plan. Terminal work is never backlog even when it has no date.
 */
export function isBacklogTask(task: MobileTaskListItem): boolean {
  if (task.status === "done" || task.status === "canceled") return false;
  return !task.dueDate && !task.plannedForDate;
}

/** Bucket active tasks into Overdue / Today / Upcoming / No date sections. */
export function groupActiveTasks(
  tasks: MobileTaskListItem[],
  todayIso: string,
): TaskSection[] {
  const overdue: MobileTaskListItem[] = [];
  const today: MobileTaskListItem[] = [];
  const upcoming: MobileTaskListItem[] = [];
  const noDate: MobileTaskListItem[] = [];

  for (const task of tasks) {
    const dueDate = task.dueDate?.slice(0, 10) ?? null;
    if (!dueDate) noDate.push(task);
    else if (dueDate < todayIso) overdue.push(task);
    else if (dueDate === todayIso) today.push(task);
    else upcoming.push(task);
  }

  const sections: TaskSection[] = [
    { key: "overdue", title: "Overdue", tone: "urgent", data: overdue.sort(byDueDateAscending) },
    { key: "today", title: "Today", tone: "accent", data: today },
    { key: "upcoming", title: "Upcoming", tone: "muted", data: upcoming.sort(byDueDateAscending) },
    { key: "no-date", title: "No date", tone: "muted", data: noDate },
  ];

  return sections.filter((section) => section.data.length > 0);
}
