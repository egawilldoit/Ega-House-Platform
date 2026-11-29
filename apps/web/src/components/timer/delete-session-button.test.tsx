// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DeleteSessionButton } from "./delete-session-button";

let container: HTMLDivElement;
let root: Root;
const action = vi.fn();

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  action.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => {
    root.render(
      <DeleteSessionButton
        sessionId="session-1"
        taskTitle="Ship the timer pill"
        returnTo="/timer"
        action={action}
      />,
    );
  });
}

describe("DeleteSessionButton", () => {
  it("renders an explicit icon control with a tooltip and accessible name", async () => {
    await render();

    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="delete-session-session-1"]',
    );
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute("aria-label")).toBe(
      "Delete session for Ship the timer pill",
    );
    expect(trigger?.getAttribute("title")).toBe("Delete session");
    expect(container.querySelector("form")).toBeNull();
  });

  it("gates deletion behind an inline confirmation form", async () => {
    await render();

    await act(async () => {
      container
        .querySelector('[data-testid="delete-session-session-1"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const form = container.querySelector<HTMLFormElement>(
      '[data-testid="delete-session-confirm-session-1"]',
    );
    expect(form).not.toBeNull();
    expect(form?.querySelector('input[name="sessionId"]')?.getAttribute("value")).toBe(
      "session-1",
    );
    expect(form?.querySelector('input[name="returnTo"]')?.getAttribute("value")).toBe(
      "/timer",
    );
    expect(form?.textContent).toContain("Delete");
    expect(form?.textContent).toContain("Cancel");
  });

  it("cancels the confirmation without submitting", async () => {
    await render();

    await act(async () => {
      container
        .querySelector('[data-testid="delete-session-session-1"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const cancel = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Cancel",
    );
    await act(async () => {
      cancel!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(
      container.querySelector('[data-testid="delete-session-confirm-session-1"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="delete-session-session-1"]'),
    ).not.toBeNull();
  });
});
