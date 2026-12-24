import { loadArchivedAncestorScope } from "@ega/data-access";
import { getTodayLocalIsoDate, shiftDateOnlyValue } from "@/lib/task-due-date";
import { buildCalendarRange, buildTaskCalendarProjection, type CalendarProjectableSession, type CalendarProjectableTask, type TaskCalendarProjection } from "@/lib/task-calendar";
import { taskViewFromLegacyInput, type TaskViewDefinition } from "@/lib/task-list";
import { applyTaskView, scopeTaskViewToAvailableOptions, type TaskViewRecord } from "@ega/application/tasks/view";
import { canExactlyCountTaskViewFilters } from "@ega/contracts/common/task-list";
import { getTaskTrackedTimeSummary } from "@/lib/task-session";
import { applyTaskWorkspaceStatus, getActiveTasksForOwner, getTaskCountForOwner, TASK_READ_PAGE_SIZE, TASK_READ_MAX_ROWS, type TaskWorkspaceScope, type TaskReadQuery } from "@/lib/services/task-read-service";
import { isMissingSupabaseTable } from "@/lib/supabase-error";
import { getTaskSavedViewDefinitionFromFilters, getTaskSavedViewFiltersFromDefinition, getTaskViewFromSavedView, normalizeTaskSavedViewFilters } from "@/lib/task-saved-views";

import { getTaskRecurrencesForTasks } from "./task-recurrence-service";
import { getTaskRemindersForTasks } from "./task-reminder-service";
import { SYSTEM_TASK_SAVED_VIEWS, type SupabaseServerClient, type TaskRecord, type TaskSavedViewSelectRow, type TasksWorkspaceCalendarOptions, type TasksWorkspaceData, type TasksWorkspaceFilters, getAuthenticatedUserId, isTaskSavedViewDefinitionJsonMissing, isTasksArchivedAtMissing, isTasksBlockedReasonMissing, resolveSupabaseClient } from "./task-service-core";

/**
 * Counts for the task list summary.
 *
 * Only counts are needed, so this issues two count-only (HEAD) queries instead
 * of transferring every task row just to read `archived_at`. `total` and
 * `active` come from the same owner-scoped (RLS) set the previous full-row read
 * used, so the summary values are unchanged; `archived` is derived as
 * total - active.
 */
export async function getTasksSummary(supabase: SupabaseServerClient): Promise<{
  total: number;
  active: number;
  archived: number;
  unavailable: boolean;
}> {
  const [totalResult, activeResult] = await Promise.all([
    supabase.from("tasks").select("id", { count: "exact", head: true }),
    supabase
      .from("tasks")
      .select("id", { count: "exact", head: true })
      .is("archived_at", null),
  ]);

  const unavailable = isTasksArchivedAtMissing(activeResult.error);
  if (totalResult.error || (activeResult.error && !unavailable)) {
    const error = totalResult.error ?? activeResult.error;
    throw new Error(`Failed to load task summary: ${error?.message ?? "unknown error"}`);
  }

  if (unavailable) {
    return { total: 0, active: 0, archived: 0, unavailable: true };
  }

  const total = totalResult.count ?? 0;
  const active = activeResult.count ?? 0;
  return { total, active, archived: Math.max(0, total - active), unavailable: false };
}

const CALENDAR_ROW_CAP = 500;

function applyTaskListFilters(
  query: TaskReadQuery,
  scopedView: TaskViewDefinition,
  todayIsoDate: string,
  activeProjectId: string | null,
  activeGoalId: string | null,
  workspaceScope?: TaskWorkspaceScope,
): TaskReadQuery {
  if (activeProjectId) query = query.eq("project_id", activeProjectId);
  if (activeGoalId) query = query.eq("goal_id", activeGoalId);

  const omitCompleted = (current: TaskReadQuery) => workspaceScope ? current : current.neq("status", "done");
  let dueWindowApplied = false;

  for (const filter of scopedView.filters) {
    if (filter.field === "status") {
      query =
        filter.operator === "is"
          ? workspaceScope
            ? applyTaskWorkspaceStatus(query, filter.values[0])
            : query.eq("status", filter.values[0])
          : filter.operator === "is_not"
            ? query.neq("status", filter.values[0])
            : filter.operator === "is_any_of"
              ? query.in("status", filter.values)
              : query.not("status", "in", `(${filter.values.join(",")})`);
    } else if (filter.field === "priority") {
      query =
        filter.operator === "is"
          ? query.eq("priority", filter.values[0])
          : filter.operator === "is_not"
            ? query.neq("priority", filter.values[0])
            : filter.operator === "is_any_of"
              ? query.in("priority", filter.values)
              : query.not("priority", "in", `(${filter.values.join(",")})`);
    } else if (filter.field === "project" || filter.field === "goal") {
      const column = filter.field === "project" ? "project_id" : "goal_id";
      if (filter.operator === "is") query = query.eq(column, filter.values[0]);
      if (filter.operator === "is_any_of") query = query.in(column, filter.values);
    } else if (filter.field === "estimate") {
      if (filter.values[0] !== "") query = query.gte("estimate_minutes", Number(filter.values[0]));
      if (filter.values[1] !== "") query = query.lte("estimate_minutes", Number(filter.values[1]));
    } else if (filter.field === "due_within_days") {
      if (!dueWindowApplied) {
        dueWindowApplied = true;
        query = query
          .gte("due_date", todayIsoDate)
          .lte("due_date", shiftDateOnlyValue(todayIsoDate, Number(filter.values[0])));
      }
    } else if (filter.field === "due_bucket" && filter.operator === "is") {
      const bucket = filter.values[0];
      if (bucket === "none") query = query.is("due_date", null);
      if (!dueWindowApplied && bucket === "overdue") {
        dueWindowApplied = true;
        query = omitCompleted(query.lt("due_date", todayIsoDate));
      }
      if (!dueWindowApplied && bucket === "today") {
        dueWindowApplied = true;
        query = omitCompleted(query.eq("due_date", todayIsoDate));
      }
      if (!dueWindowApplied && bucket === "next_7_days") {
        dueWindowApplied = true;
        query = omitCompleted(query
          .gte("due_date", todayIsoDate)
          .lte("due_date", shiftDateOnlyValue(todayIsoDate, 7)));
      }
    }
  }

  if (!workspaceScope && scopedView.activeOnly) query = query.neq("status", "done");
  if (scopedView.search) {
    query = query.ilike("title", `%${scopedView.search.replace(/[\\%_]/g, "\\$&")}%`);
  }

  return query;
}

export async function getLeanTasksWorkspace(input: {
  scope: TaskWorkspaceScope;
  /** Active board only: also load tasks completed at or after this instant. */
  doneSince?: string;
  view: TaskViewDefinition;
  projectId: string | null;
  goalId: string | null;
  today: string;
  page: number;
}) {
  const supabase = await resolveSupabaseClient();
  const userId = await getAuthenticatedUserId(supabase);
  if (!userId) throw new Error("Sign in to load tasks.");
  const ancestry = await loadArchivedAncestorScope(supabase, userId);
  if (!ancestry.ok) throw new Error("Unable to load task archive scope.");

  const countScope = async (scope: TaskWorkspaceScope, applyQuery?: (query: TaskReadQuery) => TaskReadQuery) => {
    const result = await getTaskCountForOwner({
      supabase,
      workspace: { scope, ancestry: ancestry.value },
      applyQuery: (query) => {
        const owned = query.eq("owner_user_id", userId);
        return applyQuery ? applyQuery(owned) : owned;
      },
    });
    if (result.count === null) throw new Error("Unable to count tasks.");
    return result.count;
  };

  const countsPromise = Promise.all([
    countScope("active"),
    countScope("completed"),
    countScope("archived"),
  ]).then(([active, completed, archived]) => ({ active, completed, archived }));

  const rowsPromise = (async () => {
    const scope = input.scope;
    const [projects, goals, areas] = await Promise.all([
      supabase.from("projects").select("id, name, slug, area_id").eq("owner_user_id", userId).order("name"),
      supabase.from("goals").select("id, title, project_id").eq("owner_user_id", userId).order("title"),
      supabase.from("areas").select("id, name, color, icon").eq("owner_user_id", userId).order("name"),
    ]);
    if (projects.error || goals.error || areas.error) throw new Error("Unable to load task grouping options.");
    const activeProjectId = projects.data.find((project) => project.id === input.projectId)?.id ?? null;
    const visibleGoals = goals.data.filter((goal) => !activeProjectId || goal.project_id === activeProjectId);
    const activeGoalId = visibleGoals.find((goal) => goal.id === input.goalId)?.id ?? null;
    const view = scopeTaskViewToAvailableOptions(input.view, {
      projectIds: projects.data.map((project) => project.id),
      goalIds: visibleGoals.map((goal) => goal.id),
    });
    const applyQuery = (query: TaskReadQuery) =>
      applyTaskListFilters(query, view, input.today, activeProjectId, activeGoalId, scope);
    const offset = (input.page - 1) * TASK_READ_MAX_ROWS;
    const doneSince = scope === "active" ? input.doneSince : undefined;
    const [rows, filteredTotal, inProgressCount, recentDone] = await Promise.all([
      getActiveTasksForOwner({
        supabase,
        workspace: { scope, ancestry: ancestry.value },
        applyQuery: (query) => applyQuery(query.eq("owner_user_id", userId)),
        offset,
      }),
      countScope(scope, applyQuery),
      scope === "active" ? countScope("active", (query) => query.eq("status", "in_progress")) : 0,
      doneSince
        ? getActiveTasksForOwner({
            supabase,
            workspace: { scope: "completed", ancestry: ancestry.value },
            applyQuery: (query) =>
              applyTaskListFilters(
                query.eq("owner_user_id", userId).gte("completed_at", doneSince),
                view, input.today, activeProjectId, activeGoalId, "completed",
              ),
          })
        : { data: [], errorMessage: null },
    ]);
    if (rows.errorMessage) throw new Error(rows.errorMessage);
    if (recentDone.errorMessage) throw new Error(recentDone.errorMessage);

    const archivedProjects = new Set(ancestry.value.projectIds);
    const archivedGoals = new Set(ancestry.value.goalIds);
    const projectsById = new Map(projects.data.map((project) => [project.id, project]));
    const goalsById = new Map(goals.data.map((goal) => [goal.id, goal]));
    const tasks = rows.data.map((task) => {
      const project = projectsById.get(task.project_id);
      const goal = task.goal_id ? goalsById.get(task.goal_id) : undefined;
      const inheritedArchive = archivedProjects.has(task.project_id)
        ? { kind: "project" as const, id: task.project_id, name: project?.name ?? task.projects?.name ?? "Project", slug: project?.slug ?? null }
        : task.goal_id && archivedGoals.has(task.goal_id)
          ? { kind: "goal" as const, id: task.goal_id, name: goal?.title ?? task.goals?.title ?? "Goal", slug: null }
          : null;
      return { ...task, inheritedArchive };
    });
    return {
      tasks, recentDone: recentDone.data, projects: projects.data, goals: visibleGoals, areas: areas.data,
      activeProjectId, activeGoalId, view, filteredTotal, inProgressCount,
      page: input.page, pageSize: TASK_READ_MAX_ROWS, loadedCount: tasks.length,
      truncated: filteredTotal > tasks.length,
      hasNextPage: offset + tasks.length < filteredTotal && tasks.length > 0,
    };
  })();

  const [counts, rows] = await Promise.all([countsPromise, rowsPromise]);
  return { counts, rows };
}

export async function getTasksWorkspaceData(
  filters: TasksWorkspaceFilters,
  options?: {
    supabase?: SupabaseServerClient;
    todayIsoDate?: string;
    calendar?: TasksWorkspaceCalendarOptions;
  },
): Promise<TasksWorkspaceData> {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const todayIsoDate = options?.todayIsoDate ?? getTodayLocalIsoDate();
  const calendarRange = options?.calendar
    ? buildCalendarRange({
        view: options.calendar.view,
        anchorDate: options.calendar.anchorDate,
        timezone: options.calendar.timezone,
      })
    : null;
  const calendarDateColumn =
    options?.calendar?.dateField === "planned" ? "planned_for_date" : "due_date";
  const savedViewSelectWithDefinition =
    "id, name, status, project_id, goal_id, due_filter, sort_value, definition_json, updated_at";
  const savedViewSelectLegacy =
    "id, name, status, project_id, goal_id, due_filter, sort_value, updated_at";
  const [projectsResult, goalsResult, initialSavedViewsResult, taskSummary] = await Promise.all([
    supabase.from("projects").select("id, name, slug").order("name", { ascending: true }),
    supabase
      .from("goals")
      .select("id, title, project_id")
      .order("created_at", { ascending: false }),
    supabase
      .from("task_saved_views")
      .select(savedViewSelectWithDefinition)
      .order("updated_at", { ascending: false }),
    getTasksSummary(supabase),
  ]);
  let savedViewsResult: {
    data: TaskSavedViewSelectRow[] | null;
    error: typeof initialSavedViewsResult.error;
  } = initialSavedViewsResult;

  if (isTaskSavedViewDefinitionJsonMissing(initialSavedViewsResult.error)) {
    savedViewsResult = await supabase
      .from("task_saved_views")
      .select(savedViewSelectLegacy)
      .order("updated_at", { ascending: false });
  }

  if (projectsResult.error) {
    throw new Error(`Failed to load projects: ${projectsResult.error.message}`);
  }

  if (goalsResult.error) {
    throw new Error(`Failed to load goals: ${goalsResult.error.message}`);
  }

  const savedViewsUnavailable = isMissingSupabaseTable(
    savedViewsResult.error,
    "public.task_saved_views",
  );

  if (savedViewsResult.error && !savedViewsUnavailable) {
    throw new Error(`Failed to load saved views: ${savedViewsResult.error.message}`);
  }

  const activeProjectId =
    filters.requestedProjectId &&
    projectsResult.data.some((project) => project.id === filters.requestedProjectId)
      ? filters.requestedProjectId
      : null;
  const visibleGoals = activeProjectId
    ? goalsResult.data.filter((goal) => goal.project_id === activeProjectId)
    : goalsResult.data;
  const activeGoalId =
    filters.requestedGoalId && visibleGoals.some((goal) => goal.id === filters.requestedGoalId)
      ? filters.requestedGoalId
      : null;

  const baseView =
    filters.view ??
    taskViewFromLegacyInput({
      status: filters.activeStatus,
      priority: filters.activePriorityValues,
      projectId: activeProjectId,
      goalId: activeGoalId,
      due: filters.activeDueFilter,
      dueWithinDays: filters.activeDueWithinDays,
      estimateMinMinutes: filters.activeEstimateMinMinutes,
      estimateMaxMinutes: filters.activeEstimateMaxMinutes,
      sort: filters.activeSort,
      activeOnly: filters.activeTasksOnly,
    });
  const scopedView = scopeTaskViewToAvailableOptions(baseView, {
    projectIds: projectsResult.data.map((project) => project.id),
    goalIds: visibleGoals.map((goal) => goal.id),
  });

  const applyQuery = (initial: TaskReadQuery): TaskReadQuery => {
    let query = applyTaskListFilters(initial, scopedView, todayIsoDate, activeProjectId, activeGoalId);
    if (calendarRange) {
      // Bound the read to the visible grid: only tasks whose selected date
      // field falls inside the window are loaded, never the first page of an
      // unrelated global list.
      query = query
        .gte(calendarDateColumn, calendarRange.startDate)
        .lte(calendarDateColumn, calendarRange.endDate)
        .limit(CALENDAR_ROW_CAP);
    }

    return query;
  };

  const archiveFilter = filters.activeView === "all" ? "all" : filters.activeView;
  const tasksResult = await getActiveTasksForOwner({ supabase, archiveFilter, applyQuery });

  if (tasksResult.errorMessage) {
    throw new Error(`Failed to load tasks: ${tasksResult.errorMessage}`);
  }

  const rawTasks = tasksResult.data;
  // Only pay for an exact count when the page could be truncated; a short page
  // is already the complete filtered set.
  const countResult =
    rawTasks.length >= TASK_READ_PAGE_SIZE &&
    canExactlyCountTaskViewFilters(scopedView.filters)
      ? await getTaskCountForOwner({ supabase, archiveFilter, applyQuery })
      : { count: null, errorMessage: null };
  const viewRecords: TaskViewRecord[] = rawTasks.map((task) => ({
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    projectId: task.project_id,
    projectName: task.projects?.name ?? null,
    goalId: task.goal_id,
    goalTitle: task.goals?.title ?? null,
    dueDate: task.due_date,
    plannedForDate: task.planned_for_date,
    estimateMinutes: task.estimate_minutes,
    boardRank: task.board_rank,
    focusRank: task.focus_rank,
    createdAt: task.created_at,
    updatedAt: task.updated_at,
  }));
  const viewResult = applyTaskView(viewRecords, scopedView, {
    today: todayIsoDate,
    totalCount: countResult.errorMessage ? null : countResult.count,
  });
  const recordsById = new Map(rawTasks.map((task) => [task.id, task]));
  const tasks = viewResult.items
    .map((record) => recordsById.get(record.id))
    .filter((task): task is (typeof rawTasks)[number] => Boolean(task));

  const taskIds = tasks.map((task) => task.id);
  const [taskTrackedTime, taskRemindersByTaskId, taskRecurrencesByTaskId] = await Promise.all([
    getTaskTrackedTimeSummary(supabase, taskIds),
    getTaskRemindersForTasks(supabase, taskIds),
    getTaskRecurrencesForTasks(supabase, taskIds),
  ]);
  if (!taskTrackedTime.data) {
    throw new Error(taskTrackedTime.errorMessage ?? "Failed to load task session totals.");
  }
  const taskTotalDurations = taskTrackedTime.data.trackedSecondsByTask;
  const tasksWithReminders = tasks.map((task) => ({
    ...task,
    task_reminders: taskRemindersByTaskId[task.id] ?? [],
    task_recurrences: taskRecurrencesByTaskId[task.id] ?? [],
  }));

  let calendar: TaskCalendarProjection | null = null;
  if (calendarRange && options?.calendar) {
    const userId = await getAuthenticatedUserId(supabase);
    const taskCalendarSelect =
      "id, title, status, priority, due_date, planned_for_date, scheduled_start_at, scheduled_end_at, calendar_sync_enabled, updated_at, projects(name)";

    let scheduledQuery = supabase
      .from("tasks")
      .select(taskCalendarSelect)
      .lt("scheduled_start_at", calendarRange.endUtcIso)
      .gt("scheduled_end_at", calendarRange.startUtcIso);
    if (userId) scheduledQuery = scheduledQuery.eq("owner_user_id", userId);
    if (filters.activeView === "active") {
      scheduledQuery = scheduledQuery.is("archived_at", null);
    } else if (filters.activeView === "archived") {
      scheduledQuery = scheduledQuery.not("archived_at", "is", null);
    }
    if (filters.activeStatus) {
      scheduledQuery = scheduledQuery.eq("status", filters.activeStatus);
    }
    if (filters.activeTasksOnly) {
      scheduledQuery = scheduledQuery.neq("status", "done");
    }
    if (activeProjectId) {
      scheduledQuery = scheduledQuery.eq("project_id", activeProjectId);
    }
    if (activeGoalId) {
      scheduledQuery = scheduledQuery.eq("goal_id", activeGoalId);
    }
    const scheduledResult = await scheduledQuery
      .order("scheduled_start_at", { ascending: true })
      .limit(CALENDAR_ROW_CAP);

    if (scheduledResult.error) {
      throw new Error(`Failed to load calendar schedule: ${scheduledResult.error.message}`);
    }

    let sessionsQuery = supabase
      .from("task_sessions")
      .select("id, task_id, started_at, ended_at")
      .lt("started_at", calendarRange.endUtcIso)
      .or(`ended_at.is.null,ended_at.gt.${calendarRange.startUtcIso}`)
      .order("started_at", { ascending: true })
      .limit(CALENDAR_ROW_CAP);
    if (userId) sessionsQuery = sessionsQuery.eq("owner_user_id", userId);
    const sessionsResult = await sessionsQuery;

    if (sessionsResult.error) {
      throw new Error(`Failed to load calendar sessions: ${sessionsResult.error.message}`);
    }

    const sessionRows = (sessionsResult.data ?? []) as Array<{
      id: string;
      task_id: string;
      started_at: string;
      ended_at: string | null;
    }>;
    const sessionTaskIds = Array.from(new Set(sessionRows.map((session) => session.task_id)));
    const sessionTaskTitles = new Map<string, string>();
    const visibleSessionTaskIds = new Set<string>();
    if (sessionTaskIds.length > 0) {
      let sessionTasksQuery = supabase
        .from("tasks")
        .select("id, title, project_id, goal_id, status, archived_at")
        .in("id", sessionTaskIds);
      if (userId) sessionTasksQuery = sessionTasksQuery.eq("owner_user_id", userId);
      const sessionTasksResult = await sessionTasksQuery;
      if (sessionTasksResult.error) {
        throw new Error(
          `Failed to load calendar session tasks: ${sessionTasksResult.error.message}`,
        );
      }
      for (const task of sessionTasksResult.data ?? []) {
        sessionTaskTitles.set(task.id, task.title);
        const matchesProject = !activeProjectId || task.project_id === activeProjectId;
        const matchesGoal = !activeGoalId || task.goal_id === activeGoalId;
        const matchesStatus = !filters.activeStatus || task.status === filters.activeStatus;
        const matchesActiveOnly = !filters.activeTasksOnly || task.status !== "done";
        const matchesArchive =
          filters.activeView === "active"
            ? task.archived_at === null
            : filters.activeView === "archived"
              ? task.archived_at !== null
              : true;
        if (
          matchesProject &&
          matchesGoal &&
          matchesStatus &&
          matchesActiveOnly &&
          matchesArchive
        ) {
          visibleSessionTaskIds.add(task.id);
        }
      }
    }

    const scheduledTasks = (scheduledResult.data ?? []) as unknown as CalendarProjectableTask[];
    const sessions: CalendarProjectableSession[] = sessionRows
      .filter(
        (session) =>
          visibleSessionTaskIds.has(session.task_id) ||
          // A deleted task with no verifiable scope is only shown when no
          // narrowing filter is active; its owner-scoped title is gone.
          (!sessionTaskTitles.has(session.task_id) &&
            !activeProjectId &&
            !activeGoalId &&
            !filters.activeStatus),
      )
      .map((session) => ({
        id: session.id,
        taskId: session.task_id,
        title: sessionTaskTitles.get(session.task_id) ?? "Deleted task",
        startIso: session.started_at,
        endIso: session.ended_at,
      }));

    calendar = buildTaskCalendarProjection({
      range: calendarRange,
      view: options.calendar.view,
      dateField: options.calendar.dateField,
      todayDate: todayIsoDate,
      tasks: tasksWithReminders as unknown as CalendarProjectableTask[],
      scheduledTasks,
      sessions,
      truncated:
        tasks.length >= CALENDAR_ROW_CAP ||
        scheduledTasks.length >= CALENDAR_ROW_CAP ||
        sessionRows.length >= CALENDAR_ROW_CAP,
    });
  }

  return {
    projects: projectsResult.data,
    goals: visibleGoals,
    tasks: tasksWithReminders,
    taskTotalDurations,
    taskOpenSessionIds: taskTrackedTime.data.openSessionTaskIds,
    summary: taskSummary.unavailable
      ? { total: tasks.length, active: tasks.length, archived: 0 }
      : {
          total: taskSummary.total,
          active: taskSummary.active,
          archived: taskSummary.archived,
        },
    savedViews: savedViewsUnavailable
      ? []
      : [
          ...SYSTEM_TASK_SAVED_VIEWS.map((view, index) => ({
            id: view.id,
            name: view.name,
            status: null,
            project_id: null,
            goal_id: null,
            due_filter: "all",
            sort_value: "updated_desc",
            definition_json: view.definition_json,
            updated_at: `2026-04-30T00:00:0${index}.000Z`,
            is_default: true,
          })),
          ...(savedViewsResult.data ?? []).map((view) => {
            const definition = getTaskViewFromSavedView({
              definitionJson: "definition_json" in view ? view.definition_json : null,
              status: view.status,
              projectId: view.project_id,
              goalId: view.goal_id,
              dueFilter: view.due_filter,
              sortValue: view.sort_value,
            });
            const definitionFilters = getTaskSavedViewFiltersFromDefinition(definition);
            const legacyFilters = normalizeTaskSavedViewFilters({
              status: definitionFilters.status ?? view.status,
              projectId: definitionFilters.projectId ?? view.project_id,
              goalId: definitionFilters.goalId ?? view.goal_id,
              dueFilter: view.due_filter ?? "all",
              sortValue: view.sort_value ?? "updated_desc",
              activeTasks: definitionFilters.activeTasks,
              priority: definitionFilters.priorityValues,
              estimateMinMinutes: definitionFilters.estimateMinMinutes,
              estimateMaxMinutes: definitionFilters.estimateMaxMinutes,
              dueWithinDays: definitionFilters.dueWithinDays,
            });

            return {
              id: view.id,
              name: view.name,
              status: legacyFilters.status,
              project_id: legacyFilters.projectId,
              goal_id: legacyFilters.goalId,
              due_filter: legacyFilters.dueFilter,
              sort_value: legacyFilters.sortValue,
              definition_json:
                definition ?? getTaskSavedViewDefinitionFromFilters(legacyFilters),
              updated_at: view.updated_at,
            };
          }),
        ],
    savedViewsUnavailable,
    activeProjectId,
    activeGoalId,
    view: scopedView,
    filteredTotal: viewResult.totalCount,
    loadedCount: viewResult.loadedCount,
    truncated: viewResult.truncated,
    calendar,
  };
}
export async function getTaskById(
  taskId: string,
  options?: { supabase?: SupabaseServerClient },
) {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const normalizedTaskId = taskId.trim();

  if (!normalizedTaskId) {
    return {
      errorMessage: "Task id is required.",
      data: null,
    };
  }

  let { data, error } = await supabase
    .from("tasks")
    .select(
      "id, title, description, blocked_reason, status, priority, start_date, due_date, planned_for_date, scheduled_start_at, scheduled_end_at, calendar_sync_enabled, calendar_reminder_minutes, estimate_minutes, updated_at, completed_at, project_id, goal_id, focus_rank, board_rank, archived_at, archived_by, projects(name, slug), goals(title)",
    )
    .eq("id", normalizedTaskId)
    .maybeSingle();

  if (error && isTasksBlockedReasonMissing(error)) {
    const fallbackResult = await supabase
      .from("tasks")
      .select(
        "id, title, description, status, priority, start_date, due_date, planned_for_date, scheduled_start_at, scheduled_end_at, calendar_sync_enabled, calendar_reminder_minutes, estimate_minutes, updated_at, completed_at, project_id, goal_id, focus_rank, board_rank, archived_at, archived_by, projects(name, slug), goals(title)",
      )
      .eq("id", normalizedTaskId)
      .maybeSingle();

    if (!fallbackResult.error) {
      data = fallbackResult.data
        ? {
            ...fallbackResult.data,
            blocked_reason: null,
            completed_at: fallbackResult.data.completed_at ?? null,
          }
        : null;
      error = null;
    }
  }

  if (error) {
    return {
      errorMessage: "Unable to load task right now.",
      data: null,
    };
  }

  if (!data) {
    return {
      errorMessage: null,
      data: null,
    };
  }

  const recurrencesByTaskId = await getTaskRecurrencesForTasks(supabase, [normalizedTaskId]);

  return {
    errorMessage: null,
    data: {
      ...data,
      task_reminders: [],
      task_recurrences: recurrencesByTaskId[normalizedTaskId] ?? [],
    } as TaskRecord,
  };
}
