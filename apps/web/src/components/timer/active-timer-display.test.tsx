// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ActiveTimerDisplay } from "./active-timer-display";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

let container: HTMLDivElement;
let root: Root;

const NOW = "2026-04-21T12:00:00.000Z";

function buildSession(startedAt: string, id = "session-open") {
  return {
    id,
    task_id: "task-1",
    started_at: startedAt,
    tasks: {
      id: "task-1",
      title: "Ship the workspace refinement",
      description: null,
      status: "in_progress",
      priority: "medium",
      goals: null,
      projects: { name: "LIFE", slug: "life" },
    },
  };
}

function hoursBeforeNow(hours: number, minutes = 0) {
  return new Date(
    Date.parse(NOW) - (hours * 60 + minutes) * 60 * 1000,
  ).toISOString();
}

async function renderDisplay(
  session: ReturnType<typeof buildSession>,
  props: { handoffNote?: string | null } = {},
) {
  await act(async () => {
    root.render(
      <ActiveTimerDisplay session={session} {...props} />,
    );
  });
  // The banner measures its clock in a zero-delay post-mount callback.
  await act(async () => {
    vi.advanceTimersByTime(0);
  });
}

function banner() {
  return container.querySelector('[role="status"]');
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("ActiveTimerDisplay handoff note", () => {
  it("pins the latest note for the task inside the active card", async () => {
    await renderDisplay(buildSession(hoursBeforeNow(1)), {
      handoffNote: "Resume at the session-boundary test.",
    });

    const card = container.querySelector('[data-testid="active-timer-display"]');
    expect(card?.textContent).toContain("Where you left off");
    expect(card?.textContent).toContain("Resume at the session-boundary test.");
  });

  it("omits the note block when the task has no saved note", async () => {
    await renderDisplay(buildSession(hoursBeforeNow(1)), { handoffNote: null });

    expect(container.textContent).not.toContain("Where you left off");
  });
});

describe("ActiveTimerDisplay forgotten-stop banner", () => {
  it("does not warn for a session under three hours", async () => {
    await renderDisplay(buildSession(hoursBeforeNow(2, 59)));

    expect(banner()).toBeNull();
  });

  it("shows a non-blocking status banner once the session exceeds three hours", async () => {
    await renderDisplay(buildSession(hoursBeforeNow(4, 12)));

    const warning = banner();
    expect(warning).not.toBeNull();
    expect(warning!.getAttribute("aria-live")).toBe("polite");
    expect(warning!.textContent).toContain("Running for 4h 12m — still working?");
    expect(warning!.textContent).toContain("Keep running");
    expect(warning!.textContent).toContain("Trim & stop");
  });

  it("appears while the page stays open when an active session crosses the threshold", async () => {
    await renderDisplay(buildSession(hoursBeforeNow(2, 59)));
    expect(banner()).toBeNull();

    // The pending 30-second tick adds the final 30 seconds.
    vi.setSystemTime(new Date(Date.parse(NOW) + 90 * 1000));
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });

    expect(banner()).not.toBeNull();
    expect(banner()!.textContent).toContain("3h 1m");
  });

  it("Keep running dismisses the warning only for that session", async () => {
    await renderDisplay(buildSession(hoursBeforeNow(4, 12)));
    expect(banner()).not.toBeNull();

    await act(async () => {
      const keepRunning = Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent?.trim() === "Keep running",
      );
      keepRunning!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(banner()).toBeNull();

    await renderDisplay(buildSession(hoursBeforeNow(4, 20), "session-other"));
    expect(banner()).not.toBeNull();
  });

  it("Trim & stop submits the existing stop flow for the active session", async () => {
    await renderDisplay(buildSession(hoursBeforeNow(4, 12)));

    const stopButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Trim & stop",
    );
    expect(stopButton).not.toBeUndefined();
    expect(stopButton!.getAttribute("type")).toBe("submit");

    const form = stopButton!.closest("form");
    expect(form).not.toBeNull();
    expect(
      form!.querySelector<HTMLInputElement>('input[name="sessionId"]')?.value,
    ).toBe("session-open");
    expect(
      form!.querySelector<HTMLInputElement>('input[name="returnTo"]')?.value,
    ).toBe("/timer");
  });
});
