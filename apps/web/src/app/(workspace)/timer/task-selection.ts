import { isTaskCompletedStatus } from "@/lib/task-domain";

type TimerTaskOption = {
  id: string;
  title: string;
  status: string;
};

type RankableTimerTask = TimerTaskOption & {
  projects?: { name?: string | null } | null;
};

/** Default-order bucket for a timer task option. */
export type TimerTaskGroup = "recent" | "in-progress" | "open";

/** Serializable option handed to the client combobox. */
export type TimerTaskSelectionOption = {
  id: string;
  title: string;
  projectName: string | null;
  trackedSeconds: number;
  group: TimerTaskGroup;
};

export type RankTimerTaskOptionsInput = {
  /** Task ids from the model's session history, most recent first. */
  recentTaskIds?: readonly string[];
  /** Typed filter; empty/absent returns the grouped default order. */
  query?: string;
  /** Cumulative tracked seconds keyed by task id. */
  trackedSecondsById?: Readonly<Record<string, number | null | undefined>>;
  /** Maximum options returned. Defaults to the timer task query cap of 100. */
  limit?: number;
};

export const TIMER_TASK_GROUP_LABELS: Record<TimerTaskGroup, string> = {
  recent: "Recently tracked",
  "in-progress": "In progress",
  open: "All open tasks",
};

const RECENT_TASK_LIMIT = 5;
const DEFAULT_OPTION_LIMIT = 100;
const GROUP_ORDER: Record<TimerTaskGroup, number> = {
  recent: 0,
  "in-progress": 1,
  open: 2,
};

export function isTaskCompletedForTimerStart(status: string | null | undefined) {
  return isTaskCompletedStatus(status);
}

export function getTimerStartTaskOptions<T extends TimerTaskOption>(tasks: readonly T[]) {
  return tasks.filter((task) => !isTaskCompletedForTimerStart(task.status));
}

export function getTimerStartEmptyStateCopy(totalTaskCount: number) {
  if (totalTaskCount > 0) {
    return "No active tasks available. Reopen a task to start a new session.";
  }

  return "No tasks available yet. Create a task to start tracking focused work.";
}

function isTaskInProgressForTimer(status: string | null | undefined) {
  const normalized = String(status ?? "").trim().toLowerCase();
  return normalized === "in_progress" || normalized === "in progress" || normalized === "active";
}

function normalizeQueryTokens(query: string | null | undefined) {
  return String(query ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Position at which a subsequence match starts, or -1 when the characters do
 * not appear in order. Mirrors "fuzzy" filename matching closely enough for a
 * short task list without adding a fuzzy-search dependency.
 */
function subsequenceStart(haystack: string, needle: string) {
  let cursor = 0;
  let start = -1;

  for (const character of needle) {
    const found = haystack.indexOf(character, cursor);
    if (found === -1) return -1;
    if (start === -1) start = found;
    cursor = found + 1;
  }

  return start;
}

/** Higher is better; `null` means this token does not match the field. */
function scoreField(field: string, token: string) {
  if (!field) return null;

  const index = field.indexOf(token);
  if (index === 0) return 120;
  if (index > 0) return Math.max(60, 100 - index);

  const subsequence = subsequenceStart(field, token);
  return subsequence === -1 ? null : Math.max(20, 50 - subsequence);
}

function scoreOption(option: TimerTaskSelectionOption, tokens: readonly string[]) {
  const title = option.title.toLowerCase();
  const project = option.projectName?.toLowerCase() ?? "";
  let score = 0;

  for (const token of tokens) {
    const titleScore = scoreField(title, token);
    const projectScore = scoreField(project, token);
    if (titleScore === null && projectScore === null) return null;

    // A title hit is what the person is usually searching for; only fall back
    // to the project name when the title does not match this token.
    score += titleScore ?? projectScore ?? 0;
  }

  return score;
}

/**
 * Filter and rank already-grouped options for a typed query.
 *
 * Every query token must match either the task title or the project name, so
 * "life ship" can match the LIFE project and a "Ship…" task. Matching is
 * case-insensitive: substring hits rank above ordered-subsequence hits. The
 * empty query preserves the grouped default order.
 */
export function filterTimerTaskOptions(
  options: readonly TimerTaskSelectionOption[],
  query: string | null | undefined,
): TimerTaskSelectionOption[] {
  const tokens = normalizeQueryTokens(query);
  if (tokens.length === 0) return [...options];

  return options
    .map((option, index) => ({ option, index, score: scoreOption(option, tokens) }))
    .filter(
      (entry): entry is { option: TimerTaskSelectionOption; index: number; score: number } =>
        entry.score !== null,
    )
    .sort(
      (left, right) =>
        right.score - left.score ||
        GROUP_ORDER[left.option.group] - GROUP_ORDER[right.option.group] ||
        left.index - right.index,
    )
    .map((entry) => entry.option);
}

/**
 * Build the timer combobox options in default order:
 * Recently tracked (last 5 distinct eligible tasks) → In progress → All open.
 *
 * Completed tasks never appear, a task appears in only the first group it
 * belongs to, and the typed query re-ranks the same set.
 */
export function rankTimerTaskOptions<T extends RankableTimerTask>(
  tasks: readonly T[],
  input: RankTimerTaskOptionsInput = {},
): TimerTaskSelectionOption[] {
  const eligibleTasks = getTimerStartTaskOptions(tasks);
  const eligibleById = new Map<string, T>(
    eligibleTasks.map((task) => [task.id, task] as const),
  );

  const recentIds: string[] = [];
  const recentSeen = new Set<string>();
  for (const taskId of input.recentTaskIds ?? []) {
    if (!eligibleById.has(taskId) || recentSeen.has(taskId)) continue;
    recentSeen.add(taskId);
    recentIds.push(taskId);
    if (recentIds.length >= RECENT_TASK_LIMIT) break;
  }

  const toOption = (task: T, group: TimerTaskGroup): TimerTaskSelectionOption => {
    const tracked = input.trackedSecondsById?.[task.id];
    return {
      id: task.id,
      title: task.title,
      projectName: task.projects?.name ?? null,
      trackedSeconds:
        typeof tracked === "number" && Number.isFinite(tracked) && tracked > 0
          ? Math.floor(tracked)
          : 0,
      group,
    };
  };

  const grouped: TimerTaskSelectionOption[] = [
    ...recentIds.flatMap((taskId) => {
      const task = eligibleById.get(taskId);
      return task ? [toOption(task, "recent")] : [];
    }),
    ...eligibleTasks
      .filter((task) => !recentSeen.has(task.id) && isTaskInProgressForTimer(task.status))
      .map((task) => toOption(task, "in-progress")),
    ...eligibleTasks
      .filter((task) => !recentSeen.has(task.id) && !isTaskInProgressForTimer(task.status))
      .map((task) => toOption(task, "open")),
  ];

  const requestedLimit = input.limit;
  const limit =
    typeof requestedLimit === "number" && Number.isFinite(requestedLimit)
      ? Math.max(0, Math.floor(requestedLimit))
      : DEFAULT_OPTION_LIMIT;

  return filterTimerTaskOptions(grouped, input.query).slice(0, limit);
}
