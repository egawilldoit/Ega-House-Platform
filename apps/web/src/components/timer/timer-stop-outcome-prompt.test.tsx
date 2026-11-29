// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(workspace)/timer/actions", () => ({
  submitStoppedTimerOutcomeAction: async () => {},
}));

import { TimerStopOutcomePrompt } from "./timer-stop-outcome-prompt";

let container: HTMLDivElement;
let root: Root;
let originalRequestSubmit: typeof HTMLFormElement.prototype.requestSubmit;
let requestSubmit: ReturnType<typeof vi.fn>;

async function renderPrompt(props: { sessionId?: string | null } = {}) {
  await act(async () => {
    root.render(
      <TimerStopOutcomePrompt
        taskId="task-1"
        taskTitle="Ship the workspace refinement"
        sessionId={props.sessionId === undefined ? "session-stopped" : props.sessionId}
        returnTo="/timer"
      />,
    );
  });
}

function noteInput() {
  return container.querySelector<HTMLInputElement>('input[name="handoffNote"]');
}

function typeNote(value: string) {
  const input = noteInput();
  if (!input) throw new Error("handoff note input missing");
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return input;
}

function pressKey(input: HTMLInputElement, key: string) {
  input.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    }),
  );
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  requestSubmit = vi.fn();
  originalRequestSubmit = HTMLFormElement.prototype.requestSubmit;
  HTMLFormElement.prototype.requestSubmit = requestSubmit as never;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  HTMLFormElement.prototype.requestSubmit = originalRequestSubmit;
});

describe("TimerStopOutcomePrompt handoff note", () => {
  it("renders an optional single-line note bound to the exact stopped session", async () => {
    await renderPrompt();

    expect(noteInput()).not.toBeNull();
    expect(container.querySelector('input[name="sessionId"]')?.getAttribute("value")).toBe(
      "session-stopped",
    );
    expect(noteInput()?.getAttribute("maxlength")).toBe("500");
    expect(container.textContent).toContain("Next step");
    expect(container.textContent).toContain("Enter saves and continues");
  });

  it("does not offer the note when the stopped session id is unavailable", async () => {
    await renderPrompt({ sessionId: null });

    expect(noteInput()).toBeNull();
    expect(container.querySelector('input[name="sessionId"]')).toBeNull();
  });

  it("Enter saves the note by submitting the same outcome form", async () => {
    await renderPrompt();
    const input = typeNote("Resume at the session-boundary test.");

    await act(async () => {
      pressKey(input, "Enter");
    });

    expect(requestSubmit).toHaveBeenCalledTimes(1);
    expect(noteInput()).not.toBeNull();
    expect(noteInput()?.value).toBe("Resume at the session-boundary test.");
  });

  it("Escape dismisses the note and continues without it", async () => {
    await renderPrompt();
    const input = typeNote("Discard this note");

    await act(async () => {
      pressKey(input, "Escape");
    });

    expect(requestSubmit).toHaveBeenCalledTimes(1);
    expect(noteInput()).toBeNull();
  });
});
