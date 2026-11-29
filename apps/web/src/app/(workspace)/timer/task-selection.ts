import { isTaskCanceledStatus, isTaskCompletedStatus } from "@/lib/task-domain";

type TimerTaskOption = {
  id: string;
  title: string;
  status: string;
};

type TimerTaskWithProject = TimerTaskOption & {
  projects?: { name?: string | null } | null;
};

export type TimerTaskSelectionOption = {
  id: string;
  title: string;
  projectName: string | null;
  trackedSeconds: number;
};

export function getTimerStartTaskOptions<T extends Pick<TimerTaskOption, "status">>(
  tasks: readonly T[],
) {
  return tasks.filter(
    (task) =>
      !isTaskCompletedStatus(task.status) &&
      !isTaskCanceledStatus(task.status) &&
      task.status !== "review",
  );
}

export function getTimerStartEmptyStateCopy(totalTaskCount: number) {
  if (totalTaskCount > 0) {
    return "No active tasks available. Reopen a task to start a new session.";
  }

  return "No tasks available yet. Create a task to start tracking focused work.";
}

function matchesToken(value: string, token: string) {
  let cursor = 0;
  for (const character of token) {
    const found = value.indexOf(character, cursor);
    if (found === -1) return false;
    cursor = found + 1;
  }
  return true;
}

/** Match task titles and project names while preserving newest-first order. */
export function filterTimerTaskOptions(
  options: readonly TimerTaskSelectionOption[],
  query: string,
) {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return options;

  return options.filter((option) => {
    const title = option.title.toLowerCase();
    const project = option.projectName?.toLowerCase() ?? "";
    return tokens.every((token) => matchesToken(title, token) || matchesToken(project, token));
  });
}

export function buildTimerTaskOptions(
  tasks: readonly TimerTaskWithProject[],
  trackedSecondsById: Readonly<Record<string, number | null | undefined>>,
): TimerTaskSelectionOption[] {
  return getTimerStartTaskOptions(tasks).map((task) => {
    const tracked = trackedSecondsById[task.id];
    return {
      id: task.id,
      title: task.title,
      projectName: task.projects?.name ?? null,
      trackedSeconds:
        typeof tracked === "number" && Number.isFinite(tracked) && tracked > 0
          ? Math.floor(tracked)
          : 0,
    };
  });
}
