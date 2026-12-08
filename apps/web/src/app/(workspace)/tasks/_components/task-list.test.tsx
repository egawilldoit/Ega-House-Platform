// @vitest-environment jsdom
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("@/app/(workspace)/today/work-block-actions", () => ({
  assignTaskSessionAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/tasks",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    scroll: _scroll,
    ...rest
  }: {
    href: string;
    children: ReactNode;
    scroll?: boolean;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/tasks/task-due-date-label", () => ({
  TaskDueDateLabel: ({ dueDate }: { dueDate: string | null }) =>
    dueDate ? <span>Due {dueDate}</span> : null,
}));

import type { BulkTaskResult } from "@/lib/services/task-bulk-service";
import type { TaskRecord } from "@/lib/services/task-service";
import { ToastProvider } from "@/components/ui/toast-provider";
import { TaskList } from "./task-list";
function buildTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: "task-1",
    title: "Draft weekly execution review",
    description: "Summarize the week.",
    blocked_reason: null,
    status: "todo",
    priority: "high",
    due_date: "2026-05-01",
    planned_for_date: null,
    start_date: null,
    scheduled_start_at: null,
    scheduled_end_at: null,
    calendar_sync_enabled: false,
    calendar_reminder_minutes: 10,
    estimate_minutes: 60,
    updated_at: "2026-04-28T10:00:00.000Z",
    completed_at: null,
    project_id: "project-1",
    goal_id: null,
    focus_rank: null,
    board_rank: null,
    archived_at: null,
    archived_by: null,
    projects: { name: "EGA House" },
    goals: null,
    task_reminders: [],
    task_recurrences: [],
    ...overrides,
  };
}

function applied(field: BulkTaskResult["field"]): BulkTaskResult {
  return {
    operationId: null,
    field,
    applied: 1,
    results: [],
    undoable: false,
    errorMessage: null,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  push.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render(
  tasks: TaskRecord[],
  {
    view = "active" as "active" | "completed" | "archived",
    bulkFieldAction = vi.fn(async () => ({
      ...applied("status"), operationId: "done-op",
      completion: { previousStatus: tasks[0]?.status ?? "todo", expectedUpdatedAt: "2026-05-01T00:00:00.000Z" },
    })),
    bulkArchiveAction = vi.fn(async () => applied("archive")),
    bulkCancelAction = vi.fn(async () => applied("archive")),
    unarchiveAction = vi.fn(),
    rowCancelAction = vi.fn(),
    timerAction,
    quickRescheduleAction = vi.fn(async () => ({
      errorMessage: null,
      successMessage: "Due date set to May 2, 2026.",
      date: "2026-05-02",
    })),
    commentCounts,
    ownerId = "owner-1",
  }: {
    view?: "active" | "completed" | "archived";
    bulkFieldAction?: (input: {
      taskIds: string[];
      field: string;
      value: string;
      returnTo?: string;
    }) => Promise<BulkTaskResult>;
    bulkArchiveAction?: (input: {
      taskIds: string[];
      archived: boolean;
      returnTo?: string;
    }) => Promise<BulkTaskResult>;
    bulkCancelAction?: (input: {
      taskIds: string[];
      returnTo?: string;
    }) => Promise<BulkTaskResult>;
    unarchiveAction?: (formData: FormData) => void | Promise<void>;
    rowCancelAction?: (formData: FormData) => void | Promise<void>;
    timerAction?: (formData: FormData) => void | Promise<void>;
    quickRescheduleAction?: (input: {
      taskId: string;
      preset: "today" | "tomorrow" | "next_week";
      returnTo?: string;
    }) => Promise<{
      errorMessage: string | null;
      successMessage: string | null;
      date: string | null;
    }>;
    commentCounts?: Record<string, number>;
    ownerId?: string | null;
  } = {},
) {
  const undoCompletionAction = vi.fn(async () => "success" as const);
  await act(async () => {
    root.render(
      <ToastProvider>
        <TaskList
          tasks={tasks}
          returnTo="/tasks?view=active"
          view={view}
          bulkActions={{
            bulkFieldAction,
            bulkArchiveAction,
            cancelAndArchiveAction: bulkCancelAction,
            undoCompletionAction,
          }}
          unarchiveAction={unarchiveAction}
          cancelAndArchiveAction={rowCancelAction}
          timerAction={timerAction}
          quickRescheduleAction={quickRescheduleAction}
          commentCounts={commentCounts}
          ownerId={ownerId}
        />
      </ToastProvider>,
    );
  });
  return {
    bulkFieldAction,
    bulkArchiveAction,
    bulkCancelAction,
    undoCompletionAction,
    unarchiveAction,
    rowCancelAction,
    quickRescheduleAction,
  };
}

function click(element: Element) {
  return act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

// Radix opens on a cancelable primary click and dismisses on pointerdown.
function pointerClick(element: Element) {
  return act(async () => {
    element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
    );
  });
}

async function pressRow(row: HTMLElement, key: string) {
  await act(async () => {
    row.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("TaskList", () => {
  it("renders a semantic list with title, project badge, due date and priority", async () => {
    await render([buildTask()]);

    const list = container.querySelector('ul[aria-label="Tasks"]');
    expect(list).not.toBeNull();
    expect(list?.querySelectorAll("li[data-task-row]").length).toBe(1);
    expect(container.textContent).toContain("Draft weekly execution review");
    expect(container.textContent).toContain("EGA House");
    expect(container.textContent).toContain("2026-05-01");
    expect(container.textContent).toContain("High");
  });

  it("only exposes the full title through the overflow-aware primitive", async () => {
    await render([buildTask()]);

    const row = container.querySelector<HTMLElement>("[data-task-row]");
    expect(row).not.toBeNull();

    const titleSpan = Array.from(row!.querySelectorAll("span")).find(
      (el) => el.textContent === "Draft weekly execution review" && el.className.includes("truncate"),
    );
    expect(titleSpan).toBeDefined();
    expect(titleSpan?.getAttribute("title")).toBeNull();
  });

  it("completes a task from its status checkbox and removes it from the active list", async () => {
    const { bulkFieldAction } = await render([buildTask()]);

    await click(container.querySelector('[data-testid="task-status-task-1"]')!);

    expect(bulkFieldAction).toHaveBeenCalledWith({
      taskIds: ["task-1"],
      field: "status",
      value: "done",
      receiptForCompletion: true,
      returnTo: "/tasks?view=active",
    });
    expect(container.querySelectorAll("li[data-task-row]").length).toBe(0);
    expect(container.textContent).toContain(
      "Task completed: Draft weekly execution review",
    );
  });

  it("undoes a completion and restores the row with its previous status", async () => {
    const { undoCompletionAction } = await render([
      buildTask({ status: "in_progress" }),
    ]);

    await click(container.querySelector('[data-testid="task-status-task-1"]')!);
    expect(container.querySelectorAll("li[data-task-row]").length).toBe(0);

    const undo = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Undo",
    );
    expect(undo).not.toBeUndefined();

    await act(async () => {
      undo!.click();
      await Promise.resolve();
    });

    expect(undoCompletionAction).toHaveBeenCalledExactlyOnceWith({
      taskId: "task-1",
      previousStatus: "in_progress",
      operationId: "done-op",
      expectedUpdatedAt: "2026-05-01T00:00:00.000Z",
      returnTo: "/tasks?view=active",
    });
    expect(container.querySelectorAll("li[data-task-row]").length).toBe(1);
    expect(container.textContent).toContain("Draft weekly execution review");
  });

  it("restores the row when the completion is rejected", async () => {
    const denied: BulkTaskResult = {
      operationId: null,
      field: "status",
      applied: 0,
      results: [{ taskId: "task-1", outcome: "error", message: "Not allowed" }],
      undoable: false,
      errorMessage: "You cannot complete this task.",
    };
    await render([buildTask()], {
      bulkFieldAction: vi.fn(async () => denied),
    });

    await click(container.querySelector('[data-testid="task-status-task-1"]')!);

    expect(container.querySelectorAll("li[data-task-row]").length).toBe(1);
  });

  it("shows a rejected completion checkbox action even with no rows selected", async () => {
    const denied: BulkTaskResult = {
      operationId: null,
      field: "status",
      applied: 0,
      results: [{ taskId: "task-1", outcome: "error", message: "Not allowed" }],
      undoable: false,
      errorMessage: "You cannot complete this task.",
    };
    await render([buildTask()], {
      bulkFieldAction: vi.fn(async () => denied),
    });

    expect(container.querySelector('[data-testid="task-list-message"]')).toBeNull();

    await click(container.querySelector('[data-testid="task-status-task-1"]')!);

    expect(container.querySelector('[data-testid="task-list-message"]')?.textContent).toContain(
      "You cannot complete this task.",
    );
    expect(container.querySelector('[aria-label="Bulk task actions"]')).toBeNull();
  });

  it("does not auto-open the drawer on row click, only via Details link or keyboard Enter", async () => {
    await render([buildTask()]);

    const row = container.querySelector<HTMLElement>("[data-task-row]")!;
    await click(row);
    expect(push).not.toHaveBeenCalled();

    const detailsLink = container.querySelector<HTMLAnchorElement>(
      '[data-testid="task-details-open-task-1"]',
    );
    expect(detailsLink).not.toBeNull();
    expect(detailsLink?.getAttribute("href")).toBe("/tasks?view=active&task=task-1");

    await act(async () => {
      row.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(push).toHaveBeenCalledWith(
      "/tasks?view=active&task=task-1",
      { scroll: false },
    );
  });

  it("shows Google Calendar sync state per task and filters Synced vs Not synced", async () => {
    await render([
      buildTask({ id: "t-synced", title: "Synced task", calendar_sync_enabled: true, calendar_event_id: "evt_123" }),
      buildTask({ id: "t-unsynced", title: "Unsynced task", calendar_sync_enabled: false, calendar_event_id: null }),
    ]);

    expect(container.querySelector('[data-testid="task-calendar-sync-t-synced"]')?.textContent).toContain("Synced");
    expect(container.querySelector('[data-testid="task-calendar-sync-t-unsynced"]')?.textContent).toContain("Not synced");

    await click(container.querySelector<HTMLButtonElement>('[data-testid="calendar-sync-filter-synced"]')!);
    expect(container.querySelectorAll("[data-task-row]")).toHaveLength(1);
    expect(container.textContent).toContain("Synced task");
    expect(container.textContent).not.toContain("Unsynced task");

    await click(container.querySelector<HTMLButtonElement>('[data-testid="calendar-sync-filter-not_synced"]')!);
    expect(container.querySelectorAll("[data-task-row]")).toHaveLength(1);
    expect(container.textContent).toContain("Unsynced task");
    expect(container.textContent).not.toContain("Synced task");
  });

  it("supports multi-select bulk Complete and Archive", async () => {
    const tasks = [
      buildTask({ id: "task-1" }),
      buildTask({ id: "task-2", title: "Second task" }),
    ];
    const { bulkFieldAction, bulkArchiveAction } = await render(tasks);

    const selectBoxes = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[aria-label^="Select "]'),
    );
    expect(selectBoxes.length).toBe(2);
    for (const checkbox of selectBoxes) {
      await click(checkbox);
    }

    expect(container.textContent).toContain("2 selected");

    const complete = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Complete",
    );
    await click(complete!);
    expect(bulkFieldAction).toHaveBeenCalledWith(
      expect.objectContaining({
        taskIds: ["task-1", "task-2"],
        field: "status",
        value: "done",
      }),
    );

    // A successful bulk operation clears the explicit selection, so select the
    // two rows again before exercising Archive.
    for (const checkbox of Array.from(
      container.querySelectorAll<HTMLInputElement>('input[aria-label^="Select "]'),
    )) {
      await click(checkbox);
    }
    const archive = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Archive",
    );
    await click(archive!);
    expect(bulkArchiveAction).toHaveBeenCalledWith(
      expect.objectContaining({
        taskIds: ["task-1", "task-2"],
        archived: true,
      }),
    );
  });

  it("shows an inline Restore control in the Archived view", async () => {
    const { unarchiveAction } = await render(
      [buildTask({ id: "task-done", status: "done", archived_at: "2026-05-02" })],
      { view: "archived" },
    );

    const restore = container.querySelector('[data-testid="task-restore-task-done"]');
    expect(restore).not.toBeNull();
    expect(restore?.textContent).toContain("Restore");
    expect(unarchiveAction).toBeTypeOf("function");
    const hidden = container.querySelector(
      'input[name="taskId"][value="task-done"]',
    );
    expect(hidden).not.toBeNull();
  });

  it("keeps arrow-key navigation inside the rendered rows", async () => {
    await render([
      buildTask({ id: "task-1" }),
      buildTask({ id: "task-2", title: "Second task" }),
    ]);

    const rows = Array.from(
      container.querySelectorAll<HTMLElement>("[data-task-row]"),
    );
    rows[0].focus();
    await act(async () => {
      rows[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });

    expect(document.activeElement).toBe(rows[1]);
  });

  it("starts a timer from a compact row control on active tasks only", async () => {
    const timerAction = vi.fn();
    await render([buildTask({ id: "task-1" })], { timerAction });

    const start = container.querySelector<HTMLButtonElement>(
      '[data-testid="task-start-timer-task-1"]',
    );
    expect(start).not.toBeNull();
    expect(start?.getAttribute("aria-label")).toBe(
      "Start timer for Draft weekly execution review",
    );
    expect(start?.getAttribute("title")).toBe(
      "Start timer for Draft weekly execution review",
    );

    const form = start?.closest("form");
    expect(form).not.toBeNull();
    expect(form?.querySelector('input[name="taskId"]')?.getAttribute("value")).toBe(
      "task-1",
    );
    expect(
      form?.querySelector('input[name="returnTo"]')?.getAttribute("value"),
    ).toBe("/tasks?view=active");
  });

  it("omits the row timer control for completed rows and the archived view", async () => {
    const timerAction = vi.fn();
    await render([buildTask({ id: "task-done", status: "done" })], {
      timerAction,
    });
    expect(
      container.querySelector('[data-testid="task-start-timer-task-done"]'),
    ).toBeNull();

    await act(async () => root.unmount());
    root = createRoot(container);
    await render(
      [buildTask({ id: "task-archived", archived_at: "2026-05-02" })],
      { view: "archived", timerAction },
    );
    expect(
      container.querySelector('[data-testid="task-start-timer-task-archived"]'),
    ).toBeNull();
  });

  it("shows the schedule time block and honest calendar opt-in label on scheduled rows without falsely claiming synced delivery", async () => {
    await render([
      buildTask({
        id: "task-scheduled",
        due_date: null,
        scheduled_start_at: "2026-11-25T17:30:00.000Z",
        scheduled_end_at: "2026-11-25T19:30:00.000Z",
        calendar_sync_enabled: true,
      }),
      buildTask({
        id: "task-unopted",
        due_date: null,
        scheduled_start_at: "2026-11-25T20:00:00.000Z",
        scheduled_end_at: "2026-11-25T21:00:00.000Z",
        calendar_sync_enabled: false,
      }),
    ]);

    const optedInBadge = container.querySelector(
      '[data-testid="task-schedule-task-scheduled"]',
    );
    expect(optedInBadge).not.toBeNull();
    expect(optedInBadge?.getAttribute("title")).toBe("Calendar sync enabled");
    expect(optedInBadge?.getAttribute("title")).not.toContain("Synced");

    const optedOutBadge = container.querySelector(
      '[data-testid="task-schedule-task-unopted"]',
    );
    expect(optedOutBadge?.getAttribute("title")).toBe(
      "Scheduled time block (calendar sync off)",
    );
    expect(container.textContent).not.toContain("No due date");
  });

  it("exposes an accessible hover/focus quick-action cluster without opening the drawer", async () => {
    await render([buildTask()], { timerAction: vi.fn() });

    const cluster = container.querySelector<HTMLElement>(
      '[data-testid="task-quick-actions-task-1"]',
    );
    expect(cluster).not.toBeNull();
    expect(cluster?.getAttribute("role")).toBe("group");
    expect(cluster?.getAttribute("aria-label")).toBe(
      "Quick actions for Draft weekly execution review",
    );
    // Hidden until row hover or keyboard focus, always visible on touch widths.
    expect(cluster?.className).toContain("opacity-0");
    expect(cluster?.className).toContain("group-hover:opacity-100");
    expect(cluster?.className).toContain("group-focus-within:opacity-100");
    expect(cluster?.className).toContain("max-[761px]:opacity-100");

    // Four fast actions: timer, reschedule, status, archive.
    expect(
      cluster?.querySelector('[data-testid="task-start-timer-task-1"]'),
    ).not.toBeNull();
    expect(
      cluster
        ?.querySelector('button[aria-label="Reschedule Draft weekly execution review"]')
        ?.getAttribute("aria-haspopup"),
    ).toBe("listbox");
    expect(
      cluster?.querySelector('button[aria-label^="Change status for"]'),
    ).not.toBeNull();
    expect(
      cluster?.querySelector('[data-testid="task-archive-task-1"]'),
    ).not.toBeNull();
  });

  it("submits only the relative reschedule preset so the server owns the date", async () => {
    const { quickRescheduleAction } = await render([buildTask()]);

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Reschedule Draft weekly execution review"]',
    )!;
    await pointerClick(trigger);

    const tomorrow = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]'),
    ).find((option) => option.textContent?.includes("Tomorrow"));
    expect(tomorrow).not.toBeUndefined();
    await pointerClick(tomorrow!);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // No client-computed date field: the action resolves it server-side.
    expect(quickRescheduleAction).toHaveBeenCalledWith({
      taskId: "task-1",
      preset: "tomorrow",
      returnTo: "/tasks?view=active",
    });
    expect(container.querySelector('[data-testid="task-list-message"]')?.textContent).toContain(
      "Due date set to May 2, 2026.",
    );
  });

  it("writes a status chosen from the row menu through the authorized field path", async () => {
    const { bulkFieldAction } = await render([buildTask()]);

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label^="Change status for"]',
    )!;
    await pointerClick(trigger);

    const inProgress = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]'),
    ).find((option) => option.textContent?.includes("In progress"));
    expect(inProgress).not.toBeUndefined();
    await pointerClick(inProgress!);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(bulkFieldAction).toHaveBeenCalledWith({
      taskIds: ["task-1"],
      field: "status",
      value: "in_progress",
      returnTo: "/tasks?view=active",
    });
  });

  it("refuses Blocked from the row menu without a blocked reason", async () => {
    const { bulkFieldAction } = await render([buildTask()]);

    await pointerClick(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label^="Change status for"]',
      )!,
    );
    const blocked = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="option"]'),
    ).find((option) => option.textContent?.includes("Blocked"));
    await pointerClick(blocked!);

    expect(bulkFieldAction).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="task-list-message"]')?.textContent).toContain(
      "Add a blocked reason",
    );
  });

  it("archives a single row from its quick action", async () => {
    const { bulkArchiveAction } = await render([buildTask()]);

    await click(
      container.querySelector('[data-testid="task-archive-task-1"]')!,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(bulkArchiveAction).toHaveBeenCalledWith({
      taskIds: ["task-1"],
      archived: true,
      returnTo: "/tasks?view=active",
    });
    expect(container.querySelector('[data-testid="task-list-message"]')?.textContent).toContain(
      "Task archived: Draft weekly execution review",
    );
  });

  it("offers Cancel & archive in the row actions with an owner-scoped form", async () => {
    await render([buildTask()]);

    const button = container.querySelector<HTMLButtonElement>(
      '[data-testid="task-cancel-archive-task-1"]',
    );
    expect(button).not.toBeNull();
    expect(button?.getAttribute("aria-label")).toBe("Cancel and archive task");

    const form = button?.closest("form");
    expect(form).not.toBeNull();
    expect(form?.querySelector('input[name="taskId"]')?.getAttribute("value")).toBe(
      "task-1",
    );
    expect(
      form?.querySelector('input[name="returnTo"]')?.getAttribute("value"),
    ).toBe("/tasks?view=active");
  });

  it("only exposes row Cancel & archive on active incomplete rows", async () => {
    await render([buildTask({ id: "active" })]);
    expect(
      container.querySelector('[data-testid="task-cancel-archive-active"]'),
    ).not.toBeNull();

    await act(async () => root.unmount());
    root = createRoot(container);
    await render([buildTask({ id: "active-done", status: "done" })]);
    expect(
      container.querySelector('[data-testid="task-cancel-archive-active-done"]'),
    ).toBeNull();

    await act(async () => root.unmount());
    root = createRoot(container);
    await render([buildTask({ id: "completed", status: "done" })], {
      view: "completed",
    });
    expect(
      container.querySelector('[data-testid="task-cancel-archive-completed"]'),
    ).toBeNull();

    await act(async () => root.unmount());
    root = createRoot(container);
    await render(
      [
        buildTask({
          id: "archived",
          status: "done",
          archived_at: "2026-05-02",
        }),
      ],
      { view: "archived" },
    );
    expect(
      container.querySelector('[data-testid="task-cancel-archive-archived"]'),
    ).toBeNull();
  });

  it("cancels and archives the selected rows from the bulk bar", async () => {
    const tasks = [
      buildTask({ id: "task-1" }),
      buildTask({ id: "task-2", title: "Second task" }),
    ];
    const { bulkCancelAction } = await render(tasks);

    for (const checkbox of Array.from(
      container.querySelectorAll<HTMLInputElement>('input[aria-label^="Select "]'),
    )) {
      await click(checkbox);
    }

    const cancel = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Cancel & archive",
    );
    expect(cancel).not.toBeUndefined();
    await click(cancel!);

    expect(bulkCancelAction).toHaveBeenCalledWith({
      taskIds: ["task-1", "task-2"],
      returnTo: "/tasks?view=active",
    });
  });

  it("labels canceled archived rows distinctly from completed archives", async () => {
    await render(
      [
        buildTask({
          id: "task-canceled",
          status: "canceled",
          archived_at: "2026-05-02",
        }),
        buildTask({ id: "task-done", status: "done", archived_at: "2026-05-02" }),
      ],
      { view: "archived" },
    );

    expect(container.textContent).toContain("Canceled");
    const canceledBadge = Array.from(container.querySelectorAll("span")).find(
      (span) => span.textContent?.trim() === "Canceled",
    );
    expect(canceledBadge).not.toBeUndefined();
  });

  it("moves row focus with j/k as well as ArrowDown/ArrowUp", async () => {
    await render([
      buildTask({ id: "task-1" }),
      buildTask({ id: "task-2", title: "Second task" }),
    ]);
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>("[data-task-row]"),
    );

    rows[0].focus();
    await pressRow(rows[0], "j");
    expect(document.activeElement).toBe(rows[1]);
    expect(rows[1].className).toContain("focus:outline-2");

    await pressRow(rows[1], "k");
    expect(document.activeElement).toBe(rows[0]);
  });

  it("starts j/k navigation from the page unless an editable control owns focus", async () => {
    await render([
      buildTask({ id: "task-1" }),
      buildTask({ id: "task-2", title: "Second task" }),
    ]);
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>("[data-task-row]"),
    );

    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(document.activeElement).toBe(document.body);

    await act(async () => {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "j", bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(rows[0]);

    // A page-level editable control keeps its own keyboard.
    rows[0].blur();
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
    });
    expect(document.activeElement).toBe(input);
    input.remove();
  });

  it("sets status with 1–5 on the focused row", async () => {
    const { bulkFieldAction } = await render([buildTask({ status: "todo" })]);
    const row = container.querySelector<HTMLElement>("[data-task-row]")!;
    row.focus();

    await pressRow(row, "2");
    expect(bulkFieldAction).toHaveBeenCalledWith({
      taskIds: ["task-1"],
      field: "status",
      value: "in_progress",
      returnTo: "/tasks?view=active",
    });

    vi.mocked(bulkFieldAction).mockClear();
    await pressRow(row, "5");
    // Blocked needs a reason, so the guard reports instead of writing.
    expect(bulkFieldAction).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="task-list-message"]')?.textContent).toContain(
      "Add a blocked reason",
    );
  });

  it("sets priority with p then 1–4 on the focused row", async () => {
    const { bulkFieldAction } = await render([buildTask({ priority: "high" })]);
    const row = container.querySelector<HTMLElement>("[data-task-row]")!;
    row.focus();

    await pressRow(row, "p");
    expect(container.querySelector('[data-testid="task-list-message"]')?.textContent).toContain(
      "Priority: press 1 low",
    );

    await pressRow(row, "4");
    expect(bulkFieldAction).toHaveBeenCalledWith({
      taskIds: ["task-1"],
      field: "priority",
      value: "urgent",
      returnTo: "/tasks?view=active",
    });
  });

  it("never fires character triage while an editable target owns the key", async () => {
    const { bulkFieldAction } = await render([buildTask()]);
    const list = container.querySelector("ul")!;

    for (const tag of ["input", "textarea", "select"]) {
      const control = document.createElement(tag);
      list.append(control);
      await pressRow(control, "2");
      await pressRow(control, "p");
      control.remove();
    }

    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    list.append(editable);
    await pressRow(editable, "1");
    editable.remove();

    expect(bulkFieldAction).not.toHaveBeenCalled();
  });

  it("shows a comment count badge only when the row has comments", async () => {
    await render([buildTask()], { commentCounts: {} });
    expect(
      container.querySelector('[data-testid="task-comments-task-1"]'),
    ).toBeNull();

    await act(async () => root.unmount());
    root = createRoot(container);
    await render([buildTask()], { commentCounts: { "task-1": 3 } });

    const badge = container.querySelector(
      '[data-testid="task-comments-task-1"]',
    );
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toContain("3");
    expect(badge?.getAttribute("title")).toBe("3 comments");
  });
});
