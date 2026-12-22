// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import type { CreateManualSessionFormState } from "@/app/(workspace)/timer/actions";

import { ManualSessionDialog } from "./manual-session-dialog";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => refresh() }),
}));

let container: HTMLDivElement;
let root: Root;

const tasks = [
  { id: "task-1", title: "Ship the workspace refinement", projectName: "LIFE" },
  { id: "task-2", title: "Review the timer copy", projectName: null },
];

type ActionSpy = Mock<
  (
    previous: CreateManualSessionFormState,
    formData: FormData,
  ) => Promise<CreateManualSessionFormState>
> & { nextErrorMessage: string | null };

let createAction: ActionSpy;

function buildCreateAction() {
  return Object.assign(
    vi.fn(
      (
        previous: CreateManualSessionFormState,
        formData: FormData,
      ): Promise<CreateManualSessionFormState> => {
        void previous;
        void formData;
        return Promise.resolve({
          errorMessage: createAction.nextErrorMessage,
          successMessage: createAction.nextErrorMessage ? null : "Session logged.",
        });
      },
    ),
    { nextErrorMessage: null as string | null },
  ) as unknown as ActionSpy;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  createAction = buildCreateAction();
  refresh.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.style.overflow = "";
});

function renderDialog(
  overrides: Partial<{
    tasks: typeof tasks;
    prefill: { date?: string; startTime?: string; endTime?: string };
    triggerLabel: string;
    triggerAriaLabel: string;
  }> = {},
) {
  return act(async () => {
    root.render(
      <ManualSessionDialog
        tasks={overrides.tasks ?? tasks}
        todayDate="2026-04-21"
        action={createAction}
        prefill={overrides.prefill}
        triggerLabel={overrides.triggerLabel}
        triggerAriaLabel={overrides.triggerAriaLabel}
      />,
    );
  });
}

function dialog() {
  return document.body.querySelector('[role="dialog"]');
}

function triggerButton() {
  return container.querySelector<HTMLButtonElement>(
    '[aria-label="Log a past session"]',
  );
}

async function openDialog() {
  await renderDialog();
  expect(dialog()).toBeNull();
  await act(async () => {
    triggerButton()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(dialog()).not.toBeNull();
}

function buttonByText(text: string) {
  const button = Array.from(dialog()!.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  expect(button).not.toBeUndefined();
  return button!;
}

function inputByName(name: string) {
  const input = dialog()!.querySelector<HTMLInputElement>(`[name="${name}"]`);
  expect(input).not.toBeNull();
  return input!;
}

async function setInputValue(input: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype =
    input instanceof HTMLSelectElement
      ? window.HTMLSelectElement.prototype
      : window.HTMLInputElement.prototype;
  const valueSetter = Object.getOwnPropertyDescriptor(prototype, "value")!.set!;
  await act(async () => {
    valueSetter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function submit() {
  await act(async () => {
    buttonByText("Log session").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
  });
}

describe("ManualSessionDialog", () => {
  it("opens from the + Log session trigger with owner-local date and task defaults", async () => {
    await renderDialog();
    expect(triggerButton()!.textContent).toContain("+ Log session");

    await act(async () => {
      triggerButton()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const opened = dialog();
    expect(opened).not.toBeNull();
    expect(opened!.textContent).toContain("Log session");
    expect(opened!.textContent).toContain("Record work you completed without a running timer.");
    expect(inputByName("date").value).toBe("2026-04-21");
    expect(inputByName("taskId").value).toBe("task-1");
    expect(inputByName("mode").value).toBe("times");
    expect(inputByName("startTime")).not.toBeNull();
    expect(inputByName("endTime")).not.toBeNull();
    expect(dialog()!.querySelector('[name="duration"]')).toBeNull();
  });

  it("switches between explicit times and shorthand duration", async () => {
    await openDialog();

    await act(async () => {
      buttonByText("Duration").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(inputByName("mode").value).toBe("duration");
    expect(dialog()!.querySelector('[name="duration"]')).not.toBeNull();
    expect(dialog()!.querySelector('[name="startTime"]')).toBeNull();

    await act(async () => {
      buttonByText("Start / End").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(inputByName("mode").value).toBe("times");
    expect(inputByName("startTime")).not.toBeNull();
    expect(dialog()!.querySelector('[name="duration"]')).toBeNull();
  });

  it("shows the parsed shorthand duration before submitting", async () => {
    await openDialog();
    await act(async () => {
      buttonByText("Duration").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await setInputValue(inputByName("duration"), "1h 30m");

    expect(dialog()!.textContent).toContain("1h 30m");
  });

  it("submits the selected mode and owner-local fields to the action", async () => {
    await openDialog();
    await act(async () => {
      buttonByText("Duration").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await setInputValue(inputByName("taskId"), "task-2");
    await setInputValue(inputByName("duration"), "90m");

    await submit();

    expect(createAction).toHaveBeenCalled();
    const formData = (createAction.mock.calls.at(-1) as unknown[]).find(
      (argument) => argument instanceof FormData,
    ) as FormData;
    expect(formData.get("mode")).toBe("duration");
    expect(formData.get("taskId")).toBe("task-2");
    expect(formData.get("date")).toBe("2026-04-21");
    expect(formData.get("duration")).toBe("90m");
    expect(formData.get("returnTo")).toBe("/timer");
  });

  it("keeps the dialog open with the server error and preserved values", async () => {
    createAction.nextErrorMessage = "End time must be after the start time.";
    await openDialog();
    await setInputValue(inputByName("startTime"), "10:00");
    await setInputValue(inputByName("endTime"), "09:00");

    await submit();
    await act(async () => {});

    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain(
      "End time must be after the start time.",
    );
    expect(inputByName("startTime").value).toBe("10:00");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("closes and refreshes page data after a successful save", async () => {
    await openDialog();
    await setInputValue(inputByName("startTime"), "09:00");
    await setInputValue(inputByName("endTime"), "10:30");

    await submit();
    await act(async () => {});

    expect(refresh).toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("opens prefilled with an untracked gap date, start and end time", async () => {
    await renderDialog({
      prefill: {
        date: "2026-04-20",
        startTime: "09:15",
        endTime: "10:00",
      },
      triggerLabel: "Add",
      triggerAriaLabel: "Add untracked time 9:15 AM – 10:00 AM",
    });

    const trigger = container.querySelector<HTMLButtonElement>(
      '[aria-label="Add untracked time 9:15 AM – 10:00 AM"]',
    );
    expect(trigger?.textContent).toContain("Add");
    await act(async () => {
      trigger!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(dialog()).not.toBeNull();
    expect(inputByName("date").value).toBe("2026-04-20");
    expect(inputByName("startTime").value).toBe("09:15");
    expect(inputByName("endTime").value).toBe("10:00");
    expect(inputByName("mode").value).toBe("times");
    expect(dialog()!.textContent).toContain("45m");

    await submit();
    await act(async () => {});
    expect(createAction).toHaveBeenCalled();
    const formData = (createAction.mock.calls.at(-1) as unknown[]).find(
      (argument) => argument instanceof FormData,
    ) as FormData;
    expect(formData.get("date")).toBe("2026-04-20");
    expect(formData.get("startTime")).toBe("09:15");
    expect(formData.get("endTime")).toBe("10:00");
    expect(formData.get("mode")).toBe("times");
  });

  it("disables the trigger when there are no eligible tasks", async () => {
    await renderDialog({ tasks: [] });

    expect(triggerButton()!.disabled).toBe(true);
  });
});
