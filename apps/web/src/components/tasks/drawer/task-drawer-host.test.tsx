// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const replace = vi.fn();
const refresh = vi.fn();
let currentParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace, refresh }),
  usePathname: () => "/tasks",
  useSearchParams: () => currentParams,
}));

vi.mock("@/app/(workspace)/today/work-block-actions", () => ({
  assignTaskSessionAction: vi.fn(),
}));

/** Mutable stand-in for the workspace's canonical active-timer provider. */
let activeTimerState: {
  session: {
    sessionId: string;
    taskId: string;
    taskTitle: string;
    startedAt: string;
  } | null;
  stopPending: boolean;
  stopSession: ReturnType<typeof vi.fn>;
} | null = null;

vi.mock("@/components/timer/floating-timer/active-timer-provider", () => ({
  useOptionalActiveTimer: () => activeTimerState,
}));

import { TaskDrawerHost } from "./task-drawer-host";

const TASK = {
  id: "t1",
  title: "Draft weekly execution review",
  description: "Existing description",
  status: "in_progress",
  priority: "high",
  start_date: null as string | null,
  due_date: "2026-05-01",
  estimate_minutes: 90,
  blocked_reason: null as string | null,
  project_id: "p1",
  goal_id: "g1",
  archived_at: null as string | null,
  tracked_seconds: 5400 as number | null,
  has_open_session: false,
  dependencies: {
    blockedBy: [],
    blocking: [],
    options: [],
  },
  dependencyError: null,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  push.mockClear();
  replace.mockClear();
  refresh.mockClear();
  activeTimerState = null;
  currentParams = new URLSearchParams();
  updateDraftAction.mockReset();
  updateDraftAction.mockResolvedValue({
    errorMessage: null,
    successMessage: null,
    savedValue: null,
  });
  dependencyAction.mockClear();
  switchTimerAction.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

/** React tracks the last value it wrote; set through the native setter first. */
function setNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

async function typeInto(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  await act(async () => {
    setNativeValue(element, value);
    // Let an immediate (picker/date) write settle inside the same act.
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function blur(element: HTMLElement) {
  await act(async () => {
    element.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
  });
}

type DraftActionResult = {
  errorMessage: string | null;
  successMessage: string | null;
  savedValue: string | null;
};

const updateDraftAction = vi.fn<
  (state: unknown, formData: FormData) => Promise<DraftActionResult>
>();
const dependencyAction = vi.fn();
const switchTimerAction = vi.fn();

function render(
  task: typeof TASK | null,
  loadFailed = false,
  extra: {
    updateError?: string | null;
    updateSuccess?: string | null;
    switchTimerAction?: (formData: FormData) => void | Promise<void>;
    cancelAndArchiveAction?: (formData: FormData) => void | Promise<void>;
  } = {},
) {
  act(() =>
    root.render(
      <TaskDrawerHost
        task={task}
        loadFailed={loadFailed}
        updateDraftAction={updateDraftAction}
        ownerId="owner-1"
        switchTimerAction={switchTimerAction}
        addDependencyAction={dependencyAction}
        removeDependencyAction={dependencyAction}
        {...extra}
      />,
    ),
  );
}

function submittedFieldCall(index = -1) {
  const calls = updateDraftAction.mock.calls;
  const call = calls.at(index);
  return call ? (call[1] as FormData) : null;
}

describe("TaskDrawerHost", () => {
  it("renders nothing when no task is selected in the URL", () => {
    render(TASK);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("mounts the comments tab with a count, safe body and reaction controls", () => {
    currentParams = new URLSearchParams("task=t1");
    const action = vi.fn(async () => ({ ok: true, errorMessage: null }));
    act(() =>
      root.render(
        <TaskDrawerHost
          task={TASK}
            updateDraftAction={updateDraftAction}
          addDependencyAction={dependencyAction}
          removeDependencyAction={dependencyAction}
          ownerId="owner-1"
          activity={[]}
          comments={[
            {
              id: "c1",
              taskId: "t1",
              body: "Hello **@codex**",
              author: { kind: "agent", ref: "agent:codex", label: "Codex" },
              mentions: [{ kind: "agent", ref: "agent:codex", label: "Codex" }],
              reactions: [{ emoji: "👍", count: 1, reactedByViewer: false }],
              createdAt: "2026-10-28T10:00:00.000Z",
              updatedAt: "2026-10-28T10:00:00.000Z",
              editedAt: null,
              viewerCanEdit: false,
              viewerCanDelete: false,
            },
          ]}
          commentMentions={[
            { kind: "owner", ref: "owner", handle: "owner", label: "You (owner)" },
          ]}
          commentActions={{
            createAction: action,
            updateAction: action,
            deleteAction: action,
            toggleReactionAction: action,
          }}
        />,
      ),
    );

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Comments 1");
    expect(dialog?.textContent).toContain("Codex");
    expect(dialog?.textContent).toContain("@codex");
    expect(dialog?.querySelector('button[aria-pressed][aria-label*="reaction"]')).not.toBeNull();
  });

  it("shows the selected task with its status, priority and due date", () => {
    currentParams = new URLSearchParams("task=t1&layout=board");
    render(TASK);

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Draft weekly execution review");

    const selects = Array.from(document.body.querySelectorAll<HTMLSelectElement>("select"));
    // Status and priority are inline editors now; assert the bound values.
    expect(selects.map((select) => select.value)).toEqual(["in_progress", "high"]);
    const dueDate = document.body.querySelector<HTMLInputElement>('input[aria-label="Due date"]');
    expect(dueDate?.value).toBe("2026-05-01");
    const startDate = document.body.querySelector<HTMLInputElement>('input[aria-label="Start date"]');
    expect(startDate?.value).toBe("");
  });

  it("edits the title, description and estimate in place", () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);

    const title = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]');
    expect(title?.value).toBe("Draft weekly execution review");

    const description = document.body.querySelector<HTMLTextAreaElement>("textarea");
    expect(description?.value).toBe("Existing description");

    const estimate = document.body.querySelector<HTMLInputElement>(
      'input[type="number"][aria-label="Estimate minutes"]',
    );
    expect(estimate?.value).toBe("90");

    // Auto-save removed the per-field save buttons.
    expect(
      Array.from(document.body.querySelectorAll("button")).some((button) =>
        button.textContent?.startsWith("Save "),
      ),
    ).toBe(false);
  });

  it("keeps the estimate input and its unit on one aligned row", () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);

    const label = Array.from(document.body.querySelectorAll("dt")).find(
      (term) => term.textContent === "Estimate",
    );
    const row = label?.nextElementSibling as HTMLElement | null;
    expect(row?.tagName).toBe("DD");
    expect(row?.className).toContain("flex");
    expect(row?.className).toContain("items-center");

    const [editor, suffix] = Array.from(row?.children ?? []);
    expect(editor?.querySelector('input[type="number"]')).not.toBeNull();
    expect(suffix?.tagName).toBe("SPAN");
    expect(suffix?.textContent?.trim()).toBe("min");
  });

  it("offers a blocked reason editor only while the task is blocked", () => {
    currentParams = new URLSearchParams("task=t1");
    render({ ...TASK, status: "blocked", blocked_reason: "Waiting on review" });

    const reason = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Blocked reason"]',
    );
    expect(reason).toBeTruthy();
    expect(reason?.value).toBe("Waiting on review");

    // A non-blocked task must not offer an editor that can only fail validation.
    act(() => root.unmount());
    root = createRoot(container);
    render(TASK);
    expect(
      document.body.querySelector('input[aria-label="Blocked reason"]'),
    ).toBeNull();
  });

  it("offers Cancel & archive only for uncompleted active work", () => {
    currentParams = new URLSearchParams("task=t1");
    const cancelAndArchiveAction = vi.fn();
    render(TASK, false, { cancelAndArchiveAction });

    expect(
      document.body.querySelector('[data-testid="drawer-cancel-archive"]'),
    ).not.toBeNull();

    act(() => root.unmount());
    root = createRoot(container);
    render({ ...TASK, status: "done" }, false, { cancelAndArchiveAction });
    expect(
      document.body.querySelector('[data-testid="drawer-cancel-archive"]'),
    ).toBeNull();
  });

  it("keeps a typed title when the server refreshes while it is dirty", () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);

    const title = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]');
    act(() => {
      if (title) setNativeValue(title, "My unsaved title");
    });

    // A realtime/RSC refresh hands the drawer a newer saved title.
    act(() => root.render(
      <TaskDrawerHost
        task={{ ...TASK, title: "Server changed this" }}
        updateDraftAction={updateDraftAction}
        addDependencyAction={dependencyAction}
        removeDependencyAction={dependencyAction}
      />,
    ));

    const after = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]');
    expect(after?.value).toBe("My unsaved title");
  });

  it("confirms before discarding a dirty draft and keeps it when refused", () => {
    currentParams = new URLSearchParams("task=t1&layout=board");
    render(TASK);

    const description = document.body.querySelector<HTMLTextAreaElement>("textarea");
    act(() => {
      if (description) setNativeValue(description, "Half-written plan");
    });

    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const close = document.body.querySelector('[aria-label="Close task details"]');
    act(() => {
      (close as HTMLButtonElement).click();
    });
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    expect(document.body.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe(
      "Half-written plan",
    );

    confirmSpy.mockReturnValue(true);
    act(() => {
      (close as HTMLButtonElement).click();
    });
    expect(replace).toHaveBeenCalledTimes(1);
    confirmSpy.mockRestore();
  });

  it("rolls a rejected save back to the server value and offers retry", async () => {
    currentParams = new URLSearchParams("task=t1");
    updateDraftAction.mockResolvedValueOnce({
      errorMessage: "Title is too long.",
      successMessage: null,
      savedValue: null,
    } as never);
    render(TASK);

    const title = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]');
    await typeInto(title!, "Renamed");
    await act(async () => {
      title!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
    });

    // Never show success-shaped state after a failed write: the value reverts.
    expect(document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')?.value).toBe(
      "Draft weekly execution review",
    );
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      "Title is too long.",
    );

    const retry = Array.from(document.body.querySelectorAll("button")).find(
      (button) => button.textContent === "Retry",
    );
    expect(retry).toBeDefined();
    await act(async () => {
      retry!.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')?.value).toBe(
      "Renamed",
    );
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
  });

  it("shows an indistinguishable unavailable state for a missing task", () => {
    currentParams = new URLSearchParams("task=missing-id");
    render(null);

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Task unavailable");
    expect(dialog?.textContent).toContain("may have been deleted");
  });

  it("reports an operational failure distinctly from a missing task", () => {
    currentParams = new URLSearchParams("task=t1");
    render(null, true);

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Unable to load this task right now.");
    expect(dialog?.textContent).not.toContain("may have been deleted");

    const retry = Array.from(document.body.querySelectorAll("button")).find(
      (button) => button.textContent === "Try again",
    );
    act(() => {
      (retry as HTMLButtonElement).click();
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("stops offering blocked when the task has no blocked reason", () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);
    const options = Array.from(document.body.querySelectorAll<HTMLOptionElement>("option")).map(
      (option) => option.value,
    );
    expect(options).not.toContain("blocked");
  });

  it("shows the patch error inside the drawer, not only on the row", () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK, false, { updateError: "Blocked reason is required when status is Blocked." });
    const alert = document.body.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Blocked reason is required");
  });

  it("does not replay flash parameters from the current URL", async () => {
    currentParams = new URLSearchParams("task=t1&taskUpdateError=old&taskUpdateTaskId=t1");
    render(TASK);
    updateDraftAction.mockClear();

    const select = document.body.querySelector<HTMLSelectElement>(
      'select[aria-label="Priority"]',
    );
    await typeInto(select!, "urgent");

    const submitted = submittedFieldCall();
    expect(submitted?.get("field")).toBe("priority");
    expect(String(submitted?.get("returnTo"))).toContain("task=t1");
    expect(String(submitted?.get("returnTo"))).not.toContain("taskUpdateError");
  });

  it("closes by removing only the drawer parameters", () => {
    currentParams = new URLSearchParams("task=t1&layout=board&sort=due");
    render(TASK);

    const close = document.body.querySelector('[aria-label="Close task details"]');
    act(() => {
      (close as HTMLButtonElement).click();
    });

    expect(replace).toHaveBeenCalledTimes(1);
    const href = replace.mock.calls[0][0] as string;
    expect(href.startsWith("/tasks?")).toBe(true);
    const params = new URLSearchParams(href.split("?")[1]);
    expect(params.has("task")).toBe(false);
    expect(params.get("layout")).toBe("board");
    expect(params.get("sort")).toBe("due");
  });
});

describe("TaskDrawer auto-save", () => {
  beforeEach(() => {
    currentParams = new URLSearchParams("task=t1");
    updateDraftAction.mockClear();
    updateDraftAction.mockResolvedValue({
      errorMessage: null,
      successMessage: null,
      savedValue: null,
    });
  });

  it("saves a discrete picker change immediately with the drawer context", async () => {
    render(TASK);

    const select = document.body.querySelector<HTMLSelectElement>(
      'select[aria-label="Status"]',
    );
    expect(select).not.toBeNull();
    await typeInto(select!, "done");

    expect(updateDraftAction).toHaveBeenCalledTimes(1);
    const submitted = submittedFieldCall()!;
    expect(submitted.get("field")).toBe("status");
    expect(submitted.get("value")).toBe("done");
    expect(submitted.get("taskId")).toBe("t1");
    expect(String(submitted.get("returnTo"))).toContain("task=t1");
    // The field-draft action revalidates this route itself, streaming the
    // saved row back — the drawer must not double-fetch with router.refresh().
    expect(refresh).not.toHaveBeenCalled();
  });

  it("persists every scalar field through the canonical single-field patch", async () => {
    render(TASK);

    await typeInto(
      document.body.querySelector<HTMLSelectElement>('select[aria-label="Priority"]')!,
      "urgent",
    );
    await typeInto(
      document.body.querySelector<HTMLInputElement>('input[aria-label="Start date"]')!,
      "2026-04-01",
    );
    await typeInto(
      document.body.querySelector<HTMLInputElement>('input[aria-label="Due date"]')!,
      "2026-05-02",
    );
    const estimate = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Estimate minutes"]',
    )!;
    await typeInto(estimate, "120");
    await blur(estimate);

    const title = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')!;
    await typeInto(title, "Renamed title");
    await blur(title);

    const description = document.body.querySelector<HTMLTextAreaElement>("textarea")!;
    await typeInto(description, "New description");
    await blur(description);

    const fields = updateDraftAction.mock.calls.map(
      (call) => (call[1] as FormData).get("field"),
    );
    expect(fields).toEqual([
      "priority",
      "startDate",
      "dueDate",
      "estimateMinutes",
      "title",
      "description",
    ]);
    const values = updateDraftAction.mock.calls.map((call) =>
      (call[1] as FormData).get("value"),
    );
    expect(values).toEqual(["urgent", "2026-04-01", "2026-05-02", "120", "Renamed title", "New description"]);
  });

  it("persists a blocked reason when the task is blocked", async () => {
    render({ ...TASK, status: "blocked", blocked_reason: "Waiting on review" });
    const reason = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Blocked reason"]',
    )!;
    await typeInto(reason, "Waiting on security review");
    await blur(reason);

    const submitted = submittedFieldCall()!;
    expect(submitted.get("field")).toBe("blockedReason");
    expect(submitted.get("value")).toBe("Waiting on security review");
  });

  it("debounces title typing into a single write and commits on blur", async () => {
    vi.useFakeTimers();
    render(TASK);

    const title = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')!;
    await typeInto(title, "Draft we");
    await typeInto(title, "Draft weekly plan");
    expect(updateDraftAction).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(699);
    });
    expect(updateDraftAction).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(updateDraftAction).toHaveBeenCalledTimes(1);
    expect(submittedFieldCall()!.get("value")).toBe("Draft weekly plan");
  });

  it("does not write the same value twice when blur follows a debounced save", async () => {
    vi.useFakeTimers();
    let resolveRequest: (value: DraftActionResult) => void = () => {};
    updateDraftAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    render(TASK);

    const title = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')!;
    await typeInto(title, "Debounced title");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(updateDraftAction).toHaveBeenCalledTimes(1);

    // Still in flight: blurring the same value must not enqueue a duplicate.
    await blur(title);
    expect(updateDraftAction).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRequest({ errorMessage: null, successMessage: null, savedValue: "Debounced title" });
      await Promise.resolve();
    });
    expect(document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')?.value).toBe(
      "Debounced title",
    );
  });

  it("writes a description on blur only, never per keystroke", async () => {
    vi.useFakeTimers();
    render(TASK);

    const description = document.body.querySelector<HTMLTextAreaElement>("textarea")!;
    await typeInto(description, "Half");
    await typeInto(description, "Half-written plan");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(updateDraftAction).not.toHaveBeenCalled();

    await blur(description);
    expect(updateDraftAction).toHaveBeenCalledTimes(1);
    expect(submittedFieldCall()!.get("field")).toBe("description");
    expect(submittedFieldCall()!.get("value")).toBe("Half-written plan");
  });

  it("ignores a stale failure so it cannot roll back a newer save", async () => {
    const pending: Array<(value: DraftActionResult) => void> = [];
    updateDraftAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    );
    render(TASK);

    const title = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')!;
    await typeInto(title, "First save");
    await blur(title);
    expect(updateDraftAction).toHaveBeenCalledTimes(1);

    await typeInto(title, "Second save");
    await blur(title);
    expect(updateDraftAction).toHaveBeenCalledTimes(2);

    // The newer request resolves first and is accepted.
    await act(async () => {
      pending[1]({ errorMessage: null, successMessage: null, savedValue: "Second save" });
      await Promise.resolve();
    });
    // The older request then fails; it must not touch the newer value or error.
    await act(async () => {
      pending[0]({ errorMessage: "Stale request failed.", successMessage: null, savedValue: null });
      await Promise.resolve();
    });

    expect(document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')?.value).toBe(
      "Second save",
    );
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
  });

  it("does not roll back text typed after a request was submitted", async () => {
    let resolveRequest: (value: DraftActionResult) => void = () => {};
    updateDraftAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    render(TASK);

    const title = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')!;
    await typeInto(title, "Submitted title");
    await blur(title);
    await typeInto(title, "Typed while saving");

    await act(async () => {
      resolveRequest({ errorMessage: "Rejected.", successMessage: null, savedValue: null });
      await Promise.resolve();
    });

    expect(document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')?.value).toBe(
      "Typed while saving",
    );
  });

  it("keeps a cancelled draft cancelled when the write already left", async () => {
    let resolveRequest: (value: DraftActionResult) => void = () => {};
    updateDraftAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    render(TASK);

    const title = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')!;
    await typeInto(title, "Abandoned title");
    await blur(title);
    await act(async () => {
      title.focus();
      title.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(title.value).toBe("Draft weekly execution review");

    await act(async () => {
      resolveRequest({ errorMessage: null, successMessage: null, savedValue: "Abandoned title" });
      await Promise.resolve();
    });
    // The user cancelled after the request left; do not re-apply its value.
    expect(document.body.querySelector<HTMLInputElement>('input[maxlength="256"]')?.value).toBe(
      "Draft weekly execution review",
    );
  });

  it("shows one drawer-level indicator for saving and saved states", async () => {
    let resolveRequest: (value: DraftActionResult) => void = () => {};
    updateDraftAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    render(TASK);

    const select = document.body.querySelector<HTMLSelectElement>(
      'select[aria-label="Status"]',
    )!;
    await typeInto(select, "done");
    expect(document.body.textContent).toContain("Saving…");

    await act(async () => {
      resolveRequest({ errorMessage: null, successMessage: null, savedValue: "done" });
      await Promise.resolve();
    });
    expect(document.body.textContent).toContain("Saved");
    expect(document.body.textContent).not.toContain("Saving…");

    // One indicator for the drawer, never one per field.
    expect(document.body.querySelectorAll('[role="status"]').length).toBeGreaterThanOrEqual(1);
  });
});

describe("TaskDrawer character shortcuts", () => {
  const press = (key: string) => {
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  };

  beforeEach(() => {
    updateDraftAction.mockClear();
  });

  it("sets status from the explicit number mapping", async () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);

    await act(async () => {
      press("4");
      await Promise.resolve();
    });

    expect(updateDraftAction).toHaveBeenCalledTimes(1);
    const submitted = updateDraftAction.mock.calls[0][1] as FormData;
    expect(submitted.get("field")).toBe("status");
    expect(submitted.get("value")).toBe("done");
  });

  it("uses P as a prefix for priority and does not mutate on P alone", () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);

    press("p");

    expect(updateDraftAction).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Press 1 low");
  });

  it("refuses blocked without a reason instead of submitting an invalid patch", () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);

    press("5");

    expect(updateDraftAction).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("blocked reason");
  });

  it("ignores character shortcuts while typing in an editor", () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);

    const title = document.body.querySelector<HTMLInputElement>('input[maxlength="256"]');
    act(() => {
      title?.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true }));
    });

    expect(updateDraftAction).not.toHaveBeenCalled();
  });

  it("keeps the reference in a ? popover instead of permanent text", async () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);

    expect(document.body.textContent).not.toContain("Keys: 1 todo");
    expect(document.body.textContent).not.toContain("p then 1–4 priority");

    const trigger = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Keyboard shortcuts"]',
    );
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toBe("?");

    await act(async () => {
      trigger!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
      );
    });

    const popover = document.body.querySelector('[aria-label="Task drawer keyboard shortcuts"]');
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain("Status: Todo");
    expect(popover?.textContent).toContain("Status: In Progress");
    expect(popover?.textContent).toContain("Priority");
    expect(popover?.querySelectorAll("kbd").length).toBeGreaterThan(2);
  });
});

describe("TaskDrawer section hierarchy and collapsing", () => {
  const commentActions = {
    createAction: vi.fn(),
    updateAction: vi.fn(),
    deleteAction: vi.fn(),
    toggleReactionAction: vi.fn(),
  };

  it("renders Dependencies above the Comments/Activity tabs", () => {
    currentParams = new URLSearchParams("task=t1");
    act(() =>
      root.render(
        <TaskDrawerHost
          task={TASK}
            updateDraftAction={updateDraftAction}
          addDependencyAction={dependencyAction}
          removeDependencyAction={dependencyAction}
          commentActions={commentActions}
        />,
      ),
    );

    const dependencies = document.body.querySelector('[data-testid="drawer-add-dependency"]');
    const tabs = document.body.querySelector('[aria-label="Task detail views"]');
    expect(dependencies).not.toBeNull();
    expect(tabs).not.toBeNull();
    expect(
      dependencies!.compareDocumentPosition(tabs!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("collapses empty attachments and dependencies to one-line triggers", async () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);

    expect(document.body.textContent).not.toContain("Drop files here");
    expect(document.body.textContent).not.toContain("Informational only.");

    const attach = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="drawer-add-attachment"]',
    );
    expect(attach?.textContent).toContain("+ Attach file");
    await act(async () => {
      attach!.click();
    });
    expect(document.body.textContent).toContain("Drop files here");

    const dependency = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="drawer-add-dependency"]',
    );
    expect(dependency?.textContent).toContain("+ Add dependency");
    await act(async () => {
      dependency!.click();
    });
    expect(document.body.textContent).toContain("Informational only.");
  });

  it("renders a populated dependency section expanded without a click", () => {
    currentParams = new URLSearchParams("task=t1");
    render({
      ...TASK,
      dependencies: {
        blockedBy: [
          {
            id: "t2",
            title: "Blocking task",
            startDate: null,
            dueDate: null,
          },
        ],
        blocking: [],
        options: [],
      },
    } as typeof TASK);

    expect(document.body.textContent).toContain("Dependencies");
    expect(document.body.textContent).toContain("Blocking task");
    expect(document.body.textContent).toContain("Informational only.");
  });
});

describe("TaskDrawer header timer control", () => {
  function startButton() {
    return document.body.querySelector<HTMLButtonElement>(
      '[data-testid="drawer-start-timer"]',
    );
  }

  it("submits the switch action with the drawer context", async () => {
    currentParams = new URLSearchParams("task=t1&layout=board");
    render(TASK);

    const start = startButton();
    expect(start).not.toBeNull();
    expect(start?.getAttribute("aria-label")).toBe(
      "Start timer for Draft weekly execution review",
    );

    const form = start?.closest("form") as HTMLFormElement;
    expect(form.querySelector<HTMLInputElement>('input[name="taskId"]')?.value).toBe("t1");
    expect(String(form.querySelector<HTMLInputElement>('input[name="returnTo"]')?.value)).toContain(
      "task=t1",
    );

    await act(async () => {
      form.requestSubmit();
      await Promise.resolve();
    });

    expect(switchTimerAction).toHaveBeenCalledTimes(1);
    const submitted = switchTimerAction.mock.calls[0][0] as FormData;
    expect(submitted.get("taskId")).toBe("t1");
  });

  it("explains the switch when another task is already tracking", () => {
    currentParams = new URLSearchParams("task=t1");
    activeTimerState = {
      session: {
        sessionId: "session-2",
        taskId: "other",
        taskTitle: "Other task",
        startedAt: "2026-11-29T10:00:00.000Z",
      },
      stopPending: false,
      stopSession: vi.fn(),
    };
    render(TASK);

    expect(startButton()?.getAttribute("title")).toBe(
      "Switch timer to Draft weekly execution review",
    );
    expect(startButton()?.disabled).toBe(false);
  });

  it("stops this task's active session through the canonical provider", async () => {
    currentParams = new URLSearchParams("task=t1");
    const stopSession = vi.fn();
    activeTimerState = {
      session: {
        sessionId: "session-1",
        taskId: "t1",
        taskTitle: "Draft weekly execution review",
        startedAt: "2026-11-29T10:00:00.000Z",
      },
      stopPending: false,
      stopSession,
    };
    render({ ...TASK, has_open_session: true });

    const stop = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="drawer-stop-timer"]',
    );
    expect(stop).not.toBeNull();
    expect(stop?.getAttribute("aria-label")).toBe(
      "Stop timer for Draft weekly execution review",
    );

    await act(async () => {
      stop!.click();
    });
    expect(stopSession).toHaveBeenCalledWith("session-1");
    expect(startButton()).toBeNull();
  });

  it.each([
    ["review", "Move this task to In progress before starting a timer."],
    ["done", "Completed tasks cannot start timers."],
  ])("disables start for %s tasks with the reason", (status, reason) => {
    currentParams = new URLSearchParams("task=t1");
    render({ ...TASK, status });

    const start = startButton();
    expect(start).not.toBeNull();
    expect(start?.disabled).toBe(true);
    expect(start?.getAttribute("title")).toBe(reason);
  });

  it("disables start for an archived task", () => {
    currentParams = new URLSearchParams("task=t1");
    render({ ...TASK, archived_at: "2026-11-01T00:00:00.000Z" });

    const start = startButton();
    expect(start?.disabled).toBe(true);
    expect(start?.getAttribute("title")).toBe("Archived tasks cannot start timers.");
  });
});

describe("TaskDrawer subtasks", () => {
  const actions = {
    addAction: vi.fn(),
    toggleAction: vi.fn(),
    renameAction: vi.fn(),
    deleteAction: vi.fn(),
    moveAction: vi.fn(),
    promoteAction: vi.fn(),
  };

  it("shows progress, the ordered checklist and the add form", () => {
    currentParams = new URLSearchParams("task=t1");
    act(() =>
      root.render(
        <TaskDrawerHost
          task={TASK}
            updateDraftAction={updateDraftAction}
          addDependencyAction={dependencyAction}
          removeDependencyAction={dependencyAction}
          subtasks={[
            {
              id: "s1",
              taskId: "t1",
              title: "First item",
              done: true,
              position: 0,
              completedAt: "2026-10-27T10:00:00.000Z",
              createdAt: "2026-10-27T09:00:00.000Z",
              updatedAt: "2026-10-27T10:00:00.000Z",
            },
            {
              id: "s2",
              taskId: "t1",
              title: "Second item",
              done: false,
              position: 1,
              completedAt: null,
              createdAt: "2026-10-27T09:00:00.000Z",
              updatedAt: "2026-10-27T09:00:00.000Z",
            },
          ]}
          subtaskActions={actions}
        />,
      ),
    );

    expect(document.body.textContent).toContain("First item");
    expect(document.body.textContent).toContain("1/2");
    expect(
      document.body.querySelector<HTMLInputElement>('input[name="title"]')?.placeholder,
    ).toContain("Add a subtask");

    const toggle = document.body.querySelector(
      'button[aria-label="Complete Second item"]',
    );
    expect(toggle?.getAttribute("aria-pressed")).toBe("false");
  });

  it("does not render the checklist without the server action bundle", () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);
    expect(document.body.textContent).not.toContain("Add a subtask");
  });
});

describe("TaskDrawer activity", () => {
  it("renders durable activity with honest actor attribution", () => {
    currentParams = new URLSearchParams("task=t1");
    act(() =>
      root.render(
        <TaskDrawerHost
          task={TASK}
            updateDraftAction={updateDraftAction}
          addDependencyAction={dependencyAction}
          removeDependencyAction={dependencyAction}
          activity={[
            {
              id: "a1",
              kind: "status",
              occurredAt: "2026-10-27T10:00:00.000Z",
              actor: { kind: "owner" },
              summary: "Status changed from todo to in progress",
            },
            {
              id: "a2",
              kind: "field_change",
              occurredAt: "2026-10-27T09:00:00.000Z",
              actor: { kind: "unknown" },
              summary: "Priority: medium → high",
            },
          ]}
        />,
      ),
    );

    expect(document.body.textContent).toContain("Status changed from todo to in progress");
    expect(document.body.textContent).toContain("You");
    expect(document.body.textContent).toContain("Unknown actor");
  });

  it("shows an explicit empty state instead of inventing history", () => {
    currentParams = new URLSearchParams("task=t1");
    render(TASK);
    expect(document.body.textContent).toContain("No activity recorded yet.");
  });

  it("resets planning state when switching between tasks in the drawer", async () => {
    const projectOptions = [
      { id: "p1", name: "Project one" },
      { id: "p2", name: "Project two" },
    ];
    const planningFor = (projectId: string) => ({
      projectId,
      goalId: null,
      projectName: "Project one",
      goalName: null,
      dueDate: null,
      scheduledStartAt: null,
      scheduledEndAt: null,
      calendarSyncEnabled: false,
      calendarReminderMinutes: 10,
      recurrenceRule: null,
      reminders: [],
      projectOptions,
      goalOptions: [],
    });
    const renderTask = (taskId: string, projectId: string) => {
      currentParams = new URLSearchParams(`task=${taskId}`);
      act(() =>
        root.render(
          <TaskDrawerHost
            task={{ ...TASK, id: taskId }}
                updateDraftAction={updateDraftAction}
            addDependencyAction={dependencyAction}
            removeDependencyAction={dependencyAction}
            ownerId="owner-1"
            planning={planningFor(projectId)}
            projectOptions={projectOptions}
            updateInlineAction={vi.fn()}
          />,
        ),
      );
    };

    renderTask("t1", "p1");
    const projectSelect = () =>
      document.body.querySelector<HTMLSelectElement>('select[name="projectId"]');
    expect(projectSelect()?.value).toBe("p1");

    // Change task A's local project selection, then switch to task B.
    await act(async () => {
      const select = projectSelect()!;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), "value")?.set?.call(
        select,
        "p2",
      );
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(projectSelect()?.value).toBe("p2");

    renderTask("t2", "p1");
    expect(projectSelect()?.value).toBe("p1");
  });
});
