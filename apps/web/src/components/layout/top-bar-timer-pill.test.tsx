// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ActiveTimerSessionSnapshot } from "@/lib/timer/active-timer-contract";

const timer = vi.hoisted(() => ({
  session: null as ActiveTimerSessionSnapshot | null,
  stopPending: false,
  stopSession: vi.fn(),
}));

vi.mock("next/link", async () => {
  const React = await import("react");
  return {
    default: ({
      href,
      children,
      ...props
    }: {
      href: string;
      children: React.ReactNode;
    }) => React.createElement("a", { href, ...props }, children),
  };
});

vi.mock("@/components/timer/floating-timer/active-timer-provider", () => ({
  useOptionalActiveTimer: () => ({
    session: timer.session,
    stopPending: timer.stopPending,
    stopSession: timer.stopSession,
  }),
}));

import { TopBarTimerPill } from "./top-bar-timer-pill";

const session: ActiveTimerSessionSnapshot = {
  sessionId: "session-1",
  taskId: "task-1",
  taskTitle: "Ship the global timer pill",
  projectName: "EGA House",
  projectSlug: "ega-house",
  startedAt: "2026-11-14T10:00:00.000Z",
  taskHref: "/tasks/projects/ega-house#task-task-1",
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-14T10:01:05.000Z"));
  document.title = "Timer | EGA House";
  timer.session = session;
  timer.stopPending = false;
  timer.stopSession.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

async function renderPill() {
  await act(async () => {
    root.render(<TopBarTimerPill />);
  });
}

describe("TopBarTimerPill", () => {
  it("renders the task title, live elapsed clock and stop control", async () => {
    await renderPill();

    const pill = container.querySelector('[data-testid="topbar-timer-pill"]');
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toContain("Ship the global timer pill");
    expect(pill?.textContent).toContain("00:01:05");

    const link = pill?.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/timer");
    expect(link?.getAttribute("title")).toBe("Ship the global timer pill");
    expect(link?.getAttribute("aria-label")).toContain("Ship the global timer pill");

    // The clock ticks without a server read; aria-hidden keeps the one-second
    // change out of the accessibility tree.
    const clock = pill?.querySelector(".topbar-timer-pill__clock");
    expect(clock?.getAttribute("aria-hidden")).toBe("true");

    const stop = pill?.querySelector<HTMLButtonElement>("button");
    expect(stop?.getAttribute("aria-label")).toBe(
      "Stop timer for Ship the global timer pill",
    );
    expect(stop?.getAttribute("title")).toBe("Stop timer");
  });

  it("ticks locally and mirrors minute precision into the tab title", async () => {
    await renderPill();
    expect(document.title).toBe("00:01 · EGA House");

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });

    expect(container.textContent).toContain("00:02:05");
    expect(document.title).toBe("00:02 · EGA House");
  });

  it("stops the exact active session through the canonical provider", async () => {
    await renderPill();

    const stop = container.querySelector<HTMLButtonElement>("button")!;
    await act(async () => {
      stop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(timer.stopSession).toHaveBeenCalledWith("session-1");
  });

  it("restores the previous document title when the session ends", async () => {
    await renderPill();
    expect(document.title).toBe("00:01 · EGA House");

    timer.session = null;
    await renderPill();

    expect(container.querySelector('[data-testid="topbar-timer-pill"]')).toBeNull();
    expect(document.title).toBe("Timer | EGA House");
  });

  it("captures the page title after navigation before writing the timer title", async () => {
    await renderPill();
    expect(document.title).toBe("00:01 · EGA House");

    // Next metadata replaces the title on navigation; the next tick captures
    // that page title as the restore target.
    document.title = "Tasks | EGA House";
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(document.title).toBe("00:01 · EGA House");

    timer.session = null;
    await renderPill();
    expect(document.title).toBe("Tasks | EGA House");
  });

  it("renders nothing when no session is active", async () => {
    timer.session = null;
    await renderPill();

    expect(container.querySelector('[data-testid="topbar-timer-pill"]')).toBeNull();
    expect(document.title).toBe("Timer | EGA House");
  });
});
