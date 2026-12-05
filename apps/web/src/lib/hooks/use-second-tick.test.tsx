// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSecondTick } from "./use-second-tick";

function Probe({ active = true, id }: { active?: boolean; id: string }) {
  const tickMs = useSecondTick(active);
  return <span data-testid={id}>{tickMs}</span>;
}

let container: HTMLDivElement;
let root: Root;

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-14T10:00:00.000Z"));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setVisibility("visible");
  vi.useRealTimers();
});

describe("useSecondTick", () => {
  it("runs exactly one interval for many subscribers and stops at zero", async () => {
    await act(async () => {
      root.render(
        <>
          <Probe id="a" />
          <Probe id="b" />
        </>,
      );
    });

    expect(vi.getTimerCount()).toBe(1);

    const a = container.querySelector('[data-testid="a"]');
    const b = container.querySelector('[data-testid="b"]');
    const atMount = a?.textContent;
    expect(atMount).not.toBe("0");
    expect(b?.textContent).toBe(atMount);

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(a?.textContent).not.toBe(atMount);
    expect(b?.textContent).toBe(a?.textContent);
    expect(vi.getTimerCount()).toBe(1);

    await act(async () => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start the shared interval while inactive", async () => {
    await act(async () => {
      root.render(<Probe id="idle" active={false} />);
    });

    expect(container.querySelector('[data-testid="idle"]')?.textContent).toBe("0");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("pauses while hidden and syncs immediately on visible", async () => {
    await act(async () => {
      root.render(<Probe id="vis" />);
    });
    const probe = container.querySelector('[data-testid="vis"]');
    const atMount = probe?.textContent;

    setVisibility("hidden");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(probe?.textContent).toBe(atMount);

    setVisibility("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    // Immediate sync tick on becoming visible — no timer advance needed.
    expect(probe?.textContent).not.toBe(atMount);
    expect(vi.getTimerCount()).toBe(1);
  });
});
