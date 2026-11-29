// @vitest-environment jsdom
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { TaskFilterBar } from "./task-filter-bar";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render(
  overrides: Partial<{
    view: "active" | "archived";
    search: string;
    status: "in_progress" | null;
    project: string | null;
    due: "all" | "overdue";
    returnTo: string;
    hasActiveFilters: boolean;
    activeTasksOnly: boolean;
  }> = {},
) {
  await act(async () => {
    root.render(
      <TaskFilterBar
        view={overrides.view ?? "active"}
        search={overrides.search ?? "review"}
        status={overrides.status === undefined ? "in_progress" : overrides.status}
        project={overrides.project === undefined ? "project-1" : overrides.project}
        due={overrides.due ?? "overdue"}
        projects={[
          { id: "project-1", name: "EGA House" },
          { id: "project-2", name: "Growth" },
        ]}
        returnTo={overrides.returnTo ?? "/tasks"}
        hasActiveFilters={overrides.hasActiveFilters ?? true}
        activeTasksOnly={overrides.activeTasksOnly ?? false}
      />,
    );
  });
}

function clearLink() {
  return container.querySelector('[data-testid="task-filter-clear"]');
}

describe("TaskFilterBar", () => {
  it("is one GET form with exactly Search, Status, Project and Due controls", async () => {
    await render();

    const form = container.querySelector<HTMLFormElement>(
      '[data-testid="task-filter-bar"]',
    );
    expect(form?.method).toBe("get");
    expect(form?.getAttribute("action")).toBe("/tasks");

    expect(container.querySelector('input[name="q"]')?.getAttribute("value")).toBe(
      "review",
    );
    expect(container.querySelectorAll("select").length).toBe(3);
    expect(
      container.querySelector<HTMLSelectElement>('select[name="status"]')?.value,
    ).toBe("in_progress");
    expect(
      container.querySelector<HTMLSelectElement>('select[name="project"]')?.value,
    ).toBe("project-1");
    expect(
      container.querySelector<HTMLSelectElement>('select[name="due"]')?.value,
    ).toBe("overdue");
  });

  it("applies a filter selection immediately by submitting its own form", async () => {
    await render();

    const form = container.querySelector<HTMLFormElement>(
      '[data-testid="task-filter-bar"]',
    )!;
    const requestSubmit = vi.fn();
    form.requestSubmit = requestSubmit;

    const status = container.querySelector<HTMLSelectElement>(
      'select[name="status"]',
    )!;
    await act(async () => {
      status.value = "todo";
      status.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(requestSubmit).toHaveBeenCalledTimes(1);
  });

  it("does not submit per keystroke in the search field", async () => {
    await render();

    const form = container.querySelector<HTMLFormElement>(
      '[data-testid="task-filter-bar"]',
    )!;
    const requestSubmit = vi.fn();
    form.requestSubmit = requestSubmit;

    const search = container.querySelector<HTMLInputElement>('input[name="q"]')!;
    await act(async () => {
      search.value = "weekly review";
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(requestSubmit).not.toHaveBeenCalled();
  });

  it("preserves the archived scope through a hidden view field", async () => {
    await render({ view: "archived", search: "", status: null, project: null, due: "all", returnTo: "/tasks?view=archived" });

    const hidden = container.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="view"]',
    );
    expect(hidden?.value).toBe("archived");
  });

  it("preserves the Active-tasks chip through a select submit", async () => {
    await render({ activeTasksOnly: true });

    expect(
      container.querySelector<HTMLInputElement>('input[type="hidden"][name="tasks"]')
        ?.value,
    ).toBe("active");
  });

  it("offers a clear affordance back to the unfiltered list", async () => {
    await render();

    expect(clearLink()?.getAttribute("href")).toBe("/tasks");
  });

  it("hides Clear when no filter is active", async () => {
    await render({
      search: "",
      status: null,
      project: null,
      due: "all",
      hasActiveFilters: false,
    });

    expect(clearLink()).toBeNull();
  });
});
