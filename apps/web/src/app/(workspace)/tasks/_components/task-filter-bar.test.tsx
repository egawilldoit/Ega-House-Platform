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
  return document.querySelector('[data-testid="task-filter-clear"]');
}

async function openFilters() {
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-expanded]');
  await act(async () => trigger!.click());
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
    expect(container.querySelectorAll("select").length).toBe(0);
    await openFilters();
    expect(document.querySelectorAll("select").length).toBe(3);
    expect(
      document.querySelector<HTMLSelectElement>('[data-testid="task-filter-status"]')?.value,
    ).toBe("in_progress");
    expect(
      document.querySelector<HTMLSelectElement>('[data-testid="task-filter-project"]')?.value,
    ).toBe("project-1");
    expect(
      document.querySelector<HTMLSelectElement>('[data-testid="task-filter-due"]')?.value,
    ).toBe("overdue");
    const statusValues = Array.from(
      document.querySelector<HTMLSelectElement>(
        '[data-testid="task-filter-status"]',
      )?.options ?? [],
    ).map((option) => option.value);
    expect(statusValues).toContain("canceled");
  });

  it("retains a draft filter until Apply submits the canonical GET form", async () => {
    await render();

    const form = container.querySelector<HTMLFormElement>(
      '[data-testid="task-filter-bar"]',
    )!;
    const requestSubmit = vi.fn();
    form.requestSubmit = requestSubmit;

    await openFilters();
    const status = document.querySelector<HTMLSelectElement>('[data-testid="task-filter-status"]')!;
    await act(async () => {
      status.value = "todo";
      status.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(requestSubmit).not.toHaveBeenCalled();
    expect(new FormData(form).get("status")).toBe("todo");
    const apply = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Apply");
    expect(apply?.form).toBe(form);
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

  it("preserves the archived scope through a hidden tab field", async () => {
    await render({ view: "archived", search: "", status: null, project: null, due: "all", returnTo: "/tasks?view=archived" });

    const hidden = container.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="tab"]',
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

    await openFilters();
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

    await openFilters();
    expect(clearLink()).toBeNull();
  });
});
