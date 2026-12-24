import {
  DEFAULT_TASK_DUE_FILTER,
  DEFAULT_TASK_LAYOUT,
  DEFAULT_TASK_SORT,
  buildTaskListUrl,
  isTaskDueFilter,
  isTaskSortValue,
  normalizeTaskBoardOrder,
  normalizeTaskDensity,
  parseTaskListView,
  type TaskBoardOrder,
  type TaskCalendarDateField,
  type TaskCalendarView,
  type TaskDensity,
  type TaskDueFilter,
  type TaskLayoutMode,
  type TaskSortValue,
  type TaskViewDefinition,
} from "@/lib/task-list";
import { isTaskStatus, type TaskStatus } from "@/lib/task-domain";
import { normalizeTaskViewFilter, type TaskViewFilter as TaskArchiveViewFilter } from "@/lib/task-archive";
import {
  getTaskSavedViewFiltersFromDefinition,
  normalizeTaskSavedViewFilters,
} from "@/lib/task-saved-views";
import { getTaskDrawerDetail } from "@/lib/services/task-service";
import { getTaskDrawerPlanning } from "@/lib/services/task-drawer-planning-service";
import {
  getActiveIdeaNoteCount,
  getIdeaInboxNotes,
  getIdeaNoteProjectOptions,
  type IdeaNote,
  type IdeaNoteProjectOption,
} from "@/lib/services/idea-note-service";
import { listTaskSubtasks } from "@/lib/services/subtask-service";
import { listTaskAttachments } from "@/lib/services/attachment-service";
import { getTaskActivity } from "@/lib/services/task-activity-service";
import { getTaskCommentThread, getTaskCommentCountsForTasks } from "@/lib/services/task-comment-service";
import { isFavorite } from "@/lib/services/favorite-service";
import { getLeanTasksWorkspace } from "@/lib/services/task-service";
import { getWebTimeContext } from "@/lib/services/time-context-service";
import {
  getTodayLocalIsoDate,
  isTaskDueSoon,
  isTaskDueToday,
  isTaskOverdue,
} from "@/lib/task-due-date";

export type TasksSearchParams = {
  page?: string;
  status?: string;
  project?: string;
  goal?: string;
  due?: string;
  sort?: string;
  priority?: string;
  estimateMin?: string;
  estimateMax?: string;
  dueWithin?: string;
  tasks?: string;
  archive?: string;
  layout?: string;
  density?: string;
  boardOrder?: string;
  view?: string;
  /** Table column layout (EGA-792). */
  cols?: string;
  widths?: string;
  /** Canonical toolbar parameters (EGA-791). */
  q?: string;
  group?: string;
  dir?: string;
  filter?: string | string[];
  /** `month` | `week` while `layout=calendar`. */
  cal?: string;
  /** Anchor date (YYYY-MM-DD) for the calendar window. */
  date?: string;
  /** `due` | `planned` task field used to place tasks on calendar days. */
  dateField?: string;
  taskUpdateError?: string;
  taskUpdateSuccess?: string;
  taskUpdateTaskId?: string;
  statusUpdateError?: string;
  viewError?: string;
  viewSuccess?: string;
  /** Selected task for the detail drawer (?task=<id>). */
  task?: string;
  /** `?taskMode=full` renders the detail full page instead of a side panel. */
  taskMode?: string;
  /**
   * Workbench tab: `active` (default, the board), `completed`, or `archived`.
   * A legacy saved-view id in this or `savedView` is ignored rather than
   * failing the page; the list falls back to the default Active tab.
   */
  tab?: string;
  /** Legacy saved-view deep link; never resolves server-side. */
  savedView?: string;
  /** Timeline window anchor (YYYY-MM-DD) and week/month zoom. */
  tlStart?: string;
  tlZoom?: string;
};

/** `active` is the board, which includes the Backlog column. */
export type TasksWorkbenchTab = "active" | "completed" | "archived";

/** How far back the board's Done column reaches; older work is in Completed. */
const BOARD_DONE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function normalizeTasksWorkbenchTab(
  rawTab: string | null | undefined,
  archiveView: TaskArchiveViewFilter,
  legacyCompleted: boolean,
): TasksWorkbenchTab {
  const normalized = String(rawTab ?? "").trim().toLowerCase();
  // Backlog is a board column now; its old links still land on the board.
  if (normalized === "inbox" || normalized === "backlog") return "active";
  if (normalized === "completed") return "completed";
  if (normalized === "archived") return "archived";
  if (normalized === "active") return "active";
  // No canonical tab: honor the legacy `view`/`archive` scope. The removed
  // "all" scope falls back to Active so an old link never errors.
  return archiveView === "archived" ? "archived" : legacyCompleted ? "completed" : "active";
}

export type ParsedTasksFilters = {
  activeTab: TasksWorkbenchTab;
  activeStatus: TaskStatus | null;
  activeDueFilter: TaskDueFilter;
  activeSort: TaskSortValue;
  activeLayout: TaskLayoutMode;
  activeDensity: TaskDensity;
  activeBoardOrder: TaskBoardOrder | null;
  activeCalendarView: TaskCalendarView;
  activeCalendarDate: string | null;
  activeCalendarDateField: TaskCalendarDateField;
  activeView: TaskArchiveViewFilter;
  projectParam: string | null;
  goalParam: string | null;
  savedViewDefinitionFilters: ReturnType<typeof normalizeTaskSavedViewFilters>;
  /** Canonical filter/group/sort/search definition shared with saved views. */
  view: TaskViewDefinition;
  taskUpdateError: string | null;
  taskUpdateSuccess: string | null;
  taskUpdateTaskId: string | null;
  savedViewFeedback: { error: string | null; success: string | null };
};

export type TaskPageDefaults = {
  /** Owner's durable layout for a Tasks view with no explicit `layout` param. */
  defaultLayout?: TaskLayoutMode;
};

export function parseTasksSearchParams(
  searchParams: TasksSearchParams,
  _defaults: TaskPageDefaults = {},
): ParsedTasksFilters {
  const projectParam = searchParams.project?.trim() || null;
  const goalParam = searchParams.goal?.trim() || null;
  const view = parseTaskListView(searchParams);
  const projected = getTaskSavedViewFiltersFromDefinition(view);
  const savedViewDefinitionFilters = normalizeTaskSavedViewFilters({
    activeTasks: view.activeOnly,
    priority: projected.priorityValues,
    estimateMinMinutes: projected.estimateMinMinutes,
    estimateMaxMinutes: projected.estimateMaxMinutes,
    dueWithinDays: projected.dueWithinDays,
    status: projected.status,
    projectId: projected.projectId,
    goalId: projected.goalId,
    dueFilter: projected.dueFilter,
    sortValue: projected.sortValue,
  });
  const statusFilter = view.filters.find(
    (filter) =>
      filter.field === "status" &&
      (filter.operator === "is" || filter.operator === "is_any_of") &&
      filter.values.length === 1,
  );
  const activeStatus: TaskStatus | null =
    statusFilter && isTaskStatus(statusFilter.values[0]) ? (statusFilter.values[0] as TaskStatus) : null;
  const activeDueFilter: TaskDueFilter =
    isTaskDueFilter(projected.dueFilter ?? "") ? (projected.dueFilter as TaskDueFilter) : DEFAULT_TASK_DUE_FILTER;
  const activeSort: TaskSortValue =
    isTaskSortValue(projected.sortValue ?? "") ? (projected.sortValue as TaskSortValue) : DEFAULT_TASK_SORT;
  const activeLayout = DEFAULT_TASK_LAYOUT;
  const activeDensity = normalizeTaskDensity(searchParams.density);
  const activeBoardOrder = normalizeTaskBoardOrder(searchParams.boardOrder);
  const activeCalendarDate = null;
  const activeCalendarView = "month";
  const activeCalendarDateField = "due";
  const legacyArchiveView: TaskArchiveViewFilter = normalizeTaskViewFilter(
    searchParams.archive ?? searchParams.view,
  );
  const activeTab = normalizeTasksWorkbenchTab(searchParams.tab, legacyArchiveView, activeStatus === "done" && searchParams.tasks !== "active");
  const activeView: TaskArchiveViewFilter =
    activeTab === "archived" ? "archived" : "active";
  const taskUpdateError =
    searchParams.taskUpdateError?.slice(0, 180) ?? searchParams.statusUpdateError?.slice(0, 180) ?? null;
  const taskUpdateSuccess = searchParams.taskUpdateSuccess?.slice(0, 180) ?? null;
  const taskUpdateTaskId = searchParams.taskUpdateTaskId ?? null;
  const savedViewFeedback = {
    error: searchParams.viewError?.slice(0, 180) ?? null,
    success: searchParams.viewSuccess?.slice(0, 180) ?? null,
  };
  return {
    activeTab,
    activeStatus,
    activeDueFilter,
    activeSort,
    activeLayout,
    activeDensity,
    activeCalendarView,
    activeCalendarDate,
    activeCalendarDateField,
    activeView,
    activeBoardOrder,
    projectParam,
    goalParam,
    savedViewDefinitionFilters,
    view,
    taskUpdateError,
    taskUpdateSuccess,
    taskUpdateTaskId,
    savedViewFeedback,
  };
}

/**
 * Ideas only have a title and an optional project, so a filter on anything
 * else (status, due date, priority, goal…) matches none of them.
 */
export function filterBoardIdeas(ideas: IdeaNote[], parsed: Pick<ParsedTasksFilters, "view" | "projectParam" | "goalParam">) {
  const { filters, search, activeOnly } = parsed.view;
  if (parsed.goalParam || activeOnly || filters.some((filter) => filter.field !== "project")) return [];
  const query = search.trim().toLowerCase();
  return ideas.filter((idea) =>
    (!parsed.projectParam || idea.project_id === parsed.projectParam) &&
    (!query || idea.title.toLowerCase().includes(query)),
  );
}

export async function getTasksPageModel(
  searchParams: TasksSearchParams,
  defaults: TaskPageDefaults = {},
) {
  const parsed = parseTasksSearchParams(searchParams, defaults);
  const pageParam = Number(searchParams.page);
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 && pageParam <= 10000 ? pageParam : 1;

  // Start independent reads immediately so the board has no waterfall.
  const timeContextPromise = getWebTimeContext().catch(() => null);
  const inboxCountPromise = getActiveIdeaNoteCount();
  const ideasPromise = Promise.allSettled([getIdeaInboxNotes({ view: "active" })]);
  const ideaProjectsPromise = Promise.allSettled([getIdeaNoteProjectOptions()]);
  const ownerTodayPromise = timeContextPromise.then((timeContext) =>
    timeContext?.localDate ?? getTodayLocalIsoDate(),
  );
  const workspacePromise = ownerTodayPromise.then((ownerToday) =>
    getLeanTasksWorkspace({
      scope: parsed.activeTab,
      ...(parsed.activeTab === "active"
        ? { doneSince: new Date(Date.now() - BOARD_DONE_WINDOW_MS).toISOString() }
        : {}),
      view: parsed.view,
      projectId: parsed.projectParam,
      goalId: parsed.goalParam,
      today: ownerToday,
      page,
    }),
  );

  const [timeContext, inboxCount, ideasSettled, ideaProjectsSettled, { rows, counts }, ownerToday] =
    await Promise.all([
      timeContextPromise,
      inboxCountPromise,
      ideasPromise,
      ideaProjectsPromise,
      workspacePromise,
      ownerTodayPromise,
    ]);
  const [ideasResult] = ideasSettled;
  const [ideaProjectsResult] = ideaProjectsSettled;
  const allIdeas: IdeaNote[] = ideasResult?.status === "fulfilled" ? ideasResult.value : [];
  const inboxIdeas = filterBoardIdeas(allIdeas, parsed);
  const inboxIdeasError = ideasResult?.status === "rejected" ? "Unable to load captured ideas right now." : null;
  const inboxProjects: IdeaNoteProjectOption[] = ideaProjectsResult?.status === "fulfilled" ? ideaProjectsResult.value : [];
  const accountLocalDate = timeContext?.localDate;
  const projects = rows?.projects ?? [];
  const tasks = rows?.tasks ?? [];
  const view = rows?.view ?? parsed.view;
  const summary = { ...counts, inbox: inboxCount, total: counts.active + counts.completed + counts.archived };
  const taskUrlFilters = {
    filters: view.filters,
    q: view.search,
    sortKey: view.sort.key,
    sortDirection: view.sort.direction,
    columns: view.columns,
    task: searchParams.task,
    taskMode: searchParams.taskMode,
  };
  const returnPath = buildTaskListUrl("/tasks", { ...taskUrlFilters, tab: parsed.activeTab, page });
  const inProgressCount = rows?.inProgressCount ?? 0;
  const blockedCount = tasks.filter((t) => t.status === "blocked").length;
  const overdueCount = tasks.filter((t) =>
    isTaskOverdue(t.due_date, t.status, accountLocalDate ?? undefined),
  ).length;
  const dueSoonCount = tasks.filter((t) =>
    isTaskDueSoon(t.due_date, t.status, accountLocalDate ?? undefined),
  ).length;
  const dueTodayCount = tasks.filter((t) =>
    isTaskDueToday(t.due_date, t.status, accountLocalDate ?? undefined),
  ).length;

  // The selected task may be outside the current list filters (archived tab,
  // project filter, timeline window), so always load the drawer projection by
  // id. A missing or other-owner id yields null and the drawer shows an
  // unavailable state. All independent drawer reads share one Promise.all.
  const selectedTaskId = searchParams.task?.trim() || null;
  const selectedTaskMode = searchParams.taskMode === "full" ? "full" : "panel";
  const recentDone = rows?.recentDone ?? [];
  const loadedTaskIds = [...tasks, ...recentDone].map((task) => task.id);
  const commentCountsPromise = loadedTaskIds.length
    ? getTaskCommentCountsForTasks(loadedTaskIds)
    : Promise.resolve({});
  const emptySubtasks: Awaited<ReturnType<typeof listTaskSubtasks>>["data"] = [];
  const emptyAttachments: Awaited<ReturnType<typeof listTaskAttachments>> = {
    data: [],
    errorMessage: null,
  };
  const emptyActivity: Awaited<ReturnType<typeof getTaskActivity>>["items"] = [];
  const emptyComments: Awaited<ReturnType<typeof getTaskCommentThread>> = {
    comments: [],
    mentionCandidates: [],
    errorMessage: null,
  };

  const [
    drawerResult,
    selectedTaskPlanning,
    subtasksResult,
    attachmentsResult,
    activityPageResult,
    commentsResult,
    isFavouriteResult,
    commentCounts,
  ] = await Promise.all([
    selectedTaskId
      ? getTaskDrawerDetail(selectedTaskId)
      : Promise.resolve({ kind: "unavailable" as const } as const),
    selectedTaskId ? getTaskDrawerPlanning(selectedTaskId) : Promise.resolve(null),
    selectedTaskId ? listTaskSubtasks(selectedTaskId) : Promise.resolve({ data: emptySubtasks }),
    selectedTaskId ? listTaskAttachments(selectedTaskId) : Promise.resolve(emptyAttachments),
    selectedTaskId
      ? getTaskActivity(selectedTaskId, { limit: 8 })
      : Promise.resolve({ items: emptyActivity, hasMore: false }),
    selectedTaskId ? getTaskCommentThread(selectedTaskId) : Promise.resolve(emptyComments),
    selectedTaskId ? isFavorite("task", selectedTaskId) : Promise.resolve(false),
    commentCountsPromise,
  ]);

  const selectedTask = drawerResult.kind === "found" ? drawerResult.task : null;
  const selectedTaskError = drawerResult.kind === "error";
  const selectedTaskSubtasks = subtasksResult.data ?? [];
  const selectedTaskAttachments = attachmentsResult;
  const selectedTaskActivity = activityPageResult.items;
  const selectedTaskActivityHasMore = activityPageResult.hasMore;
  const selectedTaskComments = commentsResult;
  const selectedTaskIsFavourite = isFavouriteResult;

  return {
    selectedTaskId,
    selectedTaskMode,
    selectedTask,
    selectedTaskError,
    selectedTaskSubtasks,
    selectedTaskAttachments,
    commentCounts,
    selectedTaskActivity,
    selectedTaskActivityHasMore,
    selectedTaskComments,
    selectedTaskCommentMentions: selectedTaskComments.mentionCandidates,
    selectedTaskCommentError: selectedTaskComments.errorMessage,
    selectedTaskIsFavourite,
    selectedTaskPlanning,
    inboxIdeas,
    inboxIdeasError,
    inboxProjects,
    parsed,
    projects,
    areas: rows?.areas ?? [],
    tasks,
    recentDone,
    summary,
    returnPath,
    taskUrlFilters,
    inProgressCount,
    blockedCount,
    overdueCount,
    dueSoonCount,
    dueTodayCount,
    filteredTotal: rows?.filteredTotal ?? 0,
    loadedCount: rows?.loadedCount ?? 0,
    truncated: rows?.truncated ?? false,
    hasNextPage: rows?.hasNextPage ?? false,
    page,
    ownerToday,
  };
}

export type TasksPageModel = Awaited<ReturnType<typeof getTasksPageModel>>;
