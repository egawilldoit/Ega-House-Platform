// @vitest-environment jsdom
import { act, type FormEvent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TimerTaskSelectionOption } from "../task-selection";
import { TaskCombobox } from "./task-combobox";

const OPTIONS: TimerTaskSelectionOption[] = [
  {
    id: "task-1",
    title: "Ship the timer combobox",
    projectName: "LIFE",
    trackedSeconds: 5400,
    group: "recent",
  },
  {
    id: "task-2",
    title: "Review session filters",
    projectName: "GRID",
    trackedSeconds: 600,
    group: "in-progress",
  },
  {
    id: "task-3",
    title: "Draft release notes",
    projectName: null,
    trackedSeconds: 0,
    group: "open",
  },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function renderCombobox(
  props: Partial<Parameters<typeof TaskCombobox>[0]> = {},
) {
  const onSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault());
  act(() =>
    root.render(
      <form onSubmit={onSubmit}>
        <input type="hidden" name="returnTo" value="/timer" />
        <TaskCombobox
          options={OPTIONS}
          emptyStateCopy="No active tasks available."
          hasSessionConflict={false}
          {...props}
        />
      </form>,
    ),
  );

  return {
    onSubmit,
    input: container.querySelector('[role="combobox"]') as HTMLInputElement,
    listbox: container.querySelector('[role="listbox"]') as HTMLElement,
    hiddenTask: container.querySelector('input[name="taskId"]') as HTMLInputElement,
    startButton: container.querySelector('button[type="submit"]') as HTMLButtonElement,
  };
}

function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
}

function type(input: HTMLInputElement, value: string) {
  act(() => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function focus(input: HTMLInputElement) {
  act(() => input.focus());
}

describe("TaskCombobox", () => {
  it("renders combobox semantics, a labelled input and the grouped default options", () => {
    const { input, listbox, hiddenTask } = renderCombobox();

    expect(input.getAttribute("role")).toBe("combobox");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.getAttribute("aria-controls")).toBe(listbox.id);
    expect(input.getAttribute("aria-autocomplete")).toBe("list");
    expect(input.getAttribute("aria-keyshortcuts")).toBe("f /");
    expect(input.id).not.toBe("");

    const label = container.querySelector("label") as HTMLLabelElement;
    expect(label.htmlFor).toBe(input.id);
    expect(label.textContent).toBe("Task");

    expect(listbox.hasAttribute("hidden")).toBe(true);
    expect(hiddenTask.value).toBe("task-1");

    const groupNames = Array.from(listbox.querySelectorAll('[role="group"]')).map((group) =>
      group.textContent?.replace(/\s+/g, " ").trim(),
    );
    expect(groupNames?.[0]).toContain("Recently tracked");
    expect(groupNames?.[1]).toContain("In progress");
    expect(groupNames?.[2]).toContain("All open tasks");
  });

  it("shows the project badge and cumulative tracked time on each option", () => {
    const { listbox } = renderCombobox();
    const options = Array.from(listbox.querySelectorAll('[role="option"]'));

    expect(options).toHaveLength(3);
    expect(options[0].textContent).toContain("Ship the timer combobox");
    expect(options[0].textContent).toContain("LIFE");
    expect(options[0].textContent).toContain("1h 30m");
    expect(options[1].textContent).toContain("GRID");
    expect(options[1].textContent).toContain("10m");
    expect(options[2].textContent).toContain("0m");
  });

  it("opens on focus and filters by title and project name", () => {
    const { input, listbox } = renderCombobox();

    focus(input);
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(listbox.hasAttribute("hidden")).toBe(false);

    type(input, "GRID");
    let options = Array.from(listbox.querySelectorAll('[role="option"]'));
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining("Review session filters"),
    ]);
    // A filtered list is flat relevance order, not the default group headers.
    expect(listbox.querySelectorAll('[role="group"]')).toHaveLength(0);

    type(input, "timer");
    options = Array.from(listbox.querySelectorAll('[role="option"]'));
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining("Ship the timer combobox"),
    ]);
  });

  it("reports a no-match query and disables starting", () => {
    const { input, listbox, startButton, hiddenTask } = renderCombobox();

    focus(input);
    type(input, "nothing-like-this");
    expect(listbox.textContent).toContain("No tasks match “nothing-like-this”.");
    expect(hiddenTask.value).toBe("");
    expect(startButton.disabled).toBe(true);
  });

  it("starts the highlighted task on Enter", () => {
    const { input, onSubmit, hiddenTask } = renderCombobox();

    focus(input);
    press(input, "ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toContain("task-2");

    press(input, "Enter");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(hiddenTask.value).toBe("task-2");
  });

  it("starts a clicked option immediately", () => {
    const { input, listbox, onSubmit, hiddenTask } = renderCombobox();

    focus(input);
    const second = listbox.querySelectorAll('[role="option"]')[1] as HTMLElement;
    act(() => {
      second.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(hiddenTask.value).toBe("task-2");
  });

  it("focuses and opens the picker from `/` and `F` outside editable controls", () => {
    const { input } = renderCombobox();

    expect(document.activeElement).not.toBe(input);
    press(document.body, "/");
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-expanded")).toBe("true");

    press(input, "Escape");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    act(() => input.blur());

    press(document.body, "f");
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-expanded")).toBe("true");
  });

  it("ignores the shortcut while typing, in a select, or with a modifier", () => {
    const { input } = renderCombobox();
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    container.append(textarea, select);

    act(() => textarea.focus());
    press(textarea, "/");
    expect(document.activeElement).toBe(textarea);
    expect(input.getAttribute("aria-expanded")).toBe("false");

    act(() => select.focus());
    press(select, "f");
    expect(document.activeElement).toBe(select);
    expect(input.getAttribute("aria-expanded")).toBe("false");

    press(document.body, "f", { ctrlKey: true });
    expect(document.activeElement).not.toBe(input);
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps both start paths disabled while a session conflict is unresolved", () => {
    const { input, startButton, onSubmit } = renderCombobox({ hasSessionConflict: true });

    expect(startButton.disabled).toBe(true);
    focus(input);
    press(input, "Enter");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("disables the picker when no eligible task exists", () => {
    const { input, listbox, startButton } = renderCombobox({ options: [] });

    expect(input.disabled).toBe(true);
    expect(input.placeholder).toBe("No active tasks available.");
    expect(startButton.disabled).toBe(true);
    expect(listbox.textContent).toContain("No active tasks available.");
  });
});
