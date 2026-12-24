import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

const getLeanTasksWorkspace = vi.hoisted(() => vi.fn(async ({ scope, view, page }) => ({
  counts: { active: 2, completed: 1, archived: 4 },
  rows: scope === "inbox" ? null : {
    areas: [], projects: [], view, tasks: mockTasks,
    filteredTotal: 5010, loadedCount: mockTasks.length, truncated: true, hasNextPage: page === 1,
  },
})));
const getIdeaInboxNotes = vi.hoisted(() => vi.fn(async () => []));
const getIdeaNoteProjectOptions = vi.hoisted(() => vi.fn(async () => []));
vi.mock("@/lib/services/idea-note-service", () => ({
  getActiveIdeaNoteCount: vi.fn(async () => 2),
  getIdeaInboxNotes,
  getIdeaNoteProjectOptions,
}));

const mockTasks = vi.hoisted(() => [
  {
    id: "overdue-task",
    due_date: "2026-05-01",
    status: "todo",
  },
  {
    id: "due-soon-task",
    due_date: "2026-05-08",
    status: "todo",
  },
  {
    id: "done-task",
    due_date: "2026-05-01",
    status: "done",
  },
]);

vi.mock("@/lib/services/task-service", () => ({
  getLeanTasksWorkspace,
  getTaskDrawerDetail: vi.fn(async () => ({ kind: "unavailable" })),
  getTaskById: vi.fn(async () => ({ data: null })),
}));

vi.mock("@/lib/services/attachment-service", () => ({
  listTaskAttachments: vi.fn(async () => ({ data: [], errorMessage: null })),
}));

vi.mock("@/lib/services/favorite-service", () => ({
  isFavorite: vi.fn(async () => false),
}));

vi.mock("@/lib/services/task-activity-service", () => ({
  getTaskActivity: vi.fn(async () => ({ items: [], hasMore: false, errorMessage: null })),
}));

const getTaskCommentCountsForTasks = vi.hoisted(() =>
  vi.fn(async () => ({ "overdue-task": 3, "done-task": 1 })),
);

vi.mock("@/lib/services/task-comment-service", () => ({
  getTaskCommentThread: vi.fn(async () => ({
    comments: [],
    mentionCandidates: [],
    errorMessage: null,
  })),
  getTaskCommentCountsForTasks,
}));

vi.mock("@/lib/services/subtask-service", () => ({
  listTaskSubtasks: vi.fn(async () => ({ data: [], errorMessage: null })),
  getSubtaskCountsForTasks: vi.fn(async () => ({})),
}));

const getWebTimeContext = vi.hoisted(() =>
  vi.fn(async () => ({
    timezone: "Asia/Tokyo",
    persistedTimezone: "Asia/Tokyo",
    fallback: "none",
    localDate: "2026-05-03",
  })),
);

vi.mock("@/lib/services/time-context-service", () => ({ getWebTimeContext }));

import { filterBoardIdeas, getTasksPageModel, parseTasksSearchParams } from "./tasks-page-model";

describe("getTasksPageModel", () => {
  it("loads only the requested task scope and exposes bounded results", async () => {
    getLeanTasksWorkspace.mockClear();
    getIdeaInboxNotes.mockClear();
    const model = await getTasksPageModel({ project: "project-id", q: "budget" });
    expect(getLeanTasksWorkspace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      scope: "active", today: "2026-05-03", projectId: "project-id", page: 1,
      view: expect.objectContaining({ search: "budget" }),
    }));
    expect(getIdeaInboxNotes).toHaveBeenCalledExactlyOnceWith({ view: "active" });
    expect(model.summary).toEqual({ active: 2, inbox: 2, completed: 1, archived: 4, total: 7 });
    expect(model).toMatchObject({ filteredTotal: 5010, hasNextPage: true, truncated: true });
    for (const key of ["kanbanBoard", "calendar", "groups", "timeline", "savedViews", "subtaskCounts"]) {
      expect(model).not.toHaveProperty(key);
    }
  });

  it("loads the last week of done work for the board only", async () => {
    await getTasksPageModel({});
    const { doneSince } = getLeanTasksWorkspace.mock.lastCall![0] as unknown as { doneSince: string };
    expect(Math.round((Date.now() - Date.parse(doneSince)) / 86_400_000)).toBe(7);
    await getTasksPageModel({ tab: "completed" });
    expect(getLeanTasksWorkspace.mock.lastCall![0]).not.toHaveProperty("doneSince");
  });

  it("matches ideas by title and project, and hides them for task-only filters", () => {
    const ideas = [
      { id: "1", title: "Budget app", project_id: "p" }, { id: "2", title: "Logo", project_id: null },
    ] as Parameters<typeof filterBoardIdeas>[0];
    const match = (query: Parameters<typeof parseTasksSearchParams>[0]) =>
      filterBoardIdeas(ideas, parseTasksSearchParams(query)).map(({ id }) => id);
    expect(match({})).toEqual(["1", "2"]);
    expect(match({ q: "budget" })).toEqual(["1"]);
    expect(match({ project: "p" })).toEqual(["1"]);
    expect(match({ status: "blocked" })).toEqual([]);
    expect(match({ due: "overdue" })).toEqual([]);
  });

  it.each([
    [{ tasks: "active" }, "active"],
    [{ status: "done" }, "completed"],
    [{ view: "archived" }, "archived"],
    [{ tab: "completed" }, "completed"],
    [{ tab: "backlog" }, "active"],
    [{ tab: "inbox" }, "active"],
    [{ tab: "active", status: "done" }, "active"],
  ])("normalizes %o to %s", async (query, scope) => {
    const model = await getTasksPageModel(query);
    expect(model.parsed.activeTab).toBe(scope);
  });

  it("ignores retired layout and saved-view links while preserving filters and the drawer", async () => {
    const model = await getTasksPageModel({
      layout: "calendar", savedView: "legacy", task: "task-id", taskMode: "full",
      q: "budget", due: "today", status: "todo", cols: "task,project,status", widths: "status:400",
    }, { defaultLayout: "kanban" });
    const params = new URL(model.returnPath, "https://example.com").searchParams;
    expect(model.parsed.activeLayout).toBe("list");
    expect(params.has("layout")).toBe(false);
    expect(params.has("savedView")).toBe(false);
    expect(params.get("task")).toBe("task-id");
    expect(params.get("taskMode")).toBe("full");
    expect(params.get("q")).toBe("budget");
    expect(params.get("cols")).toBe("task,project,status");
    expect(params.get("widths")).toBe("status:400");
    expect(model.selectedTaskMode).toBe("full");
  });

  it("uses the account-local date for due counts", async () => {
    const model = await getTasksPageModel({});
    expect(model.overdueCount).toBe(1);
    expect(model.dueSoonCount).toBe(1);
  });

  it("aggregates comment counts for the loaded task rows in a single read", async () => {
    getTaskCommentCountsForTasks.mockClear();
    const model = await getTasksPageModel({});
    expect(getTaskCommentCountsForTasks).toHaveBeenCalledExactlyOnceWith([
      "overdue-task", "due-soon-task", "done-task",
    ]);
    expect(model.commentCounts).toEqual({ "overdue-task": 3, "done-task": 1 });
  });

  it("keeps unrelated reads out of the task model", () => {
    const source = readFileSync(resolve("src/app/(workspace)/tasks/_lib/tasks-page-model.ts"), "utf8");
    expect(source).not.toMatch(/getTasksWorkspaceData|getCalendarIntegrationSettings|getCalendarTaskFormDefaults|sortFocusQueueTasks|resolvedSavedViewFeedback/);
  });
});
