// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  undo: vi.fn(),
  showUndo: vi.fn(),
}));

vi.mock("../inbox-actions", () => ({
  captureTaskInboxAction: mocks.capture,
  undoTaskInboxCaptureAction: mocks.undo,
}));

vi.mock("@/components/ui/use-undo-toast", () => ({
  useUndoToast: () => ({ showUndo: mocks.showUndo }),
}));

import { TaskCaptureBar } from "./task-capture-bar";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.capture.mockReset();
  mocks.undo.mockReset();
  mocks.showUndo.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function setValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("TaskCaptureBar", () => {
  it("renders a capture error in normal flow below the input row", async () => {
    mocks.capture.mockResolvedValue({
      capture: null,
      error: "Unable to capture this task right now.",
    });

    await act(async () => {
      root.render(<TaskCaptureBar />);
    });

    const input = container.querySelector<HTMLInputElement>(
      "#task-capture-title",
    )!;
    await act(async () => setValue(input, "A task that fails"));

    const form = container.querySelector<HTMLFormElement>("#qa")!;
    expect(form.className).toContain("flex-col");

    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const alert = container.querySelector<HTMLElement>('[role="alert"]');
    expect(alert?.textContent).toBe("Unable to capture this task right now.");
    expect(alert?.className).not.toContain("absolute");
    expect(alert?.parentElement).toBe(form);

    const inputRow = alert?.previousElementSibling as HTMLElement | null;
    expect(inputRow?.querySelector("#task-capture-title")).not.toBeNull();
    expect(inputRow?.querySelector('button[type="submit"]')).not.toBeNull();
  });
});
