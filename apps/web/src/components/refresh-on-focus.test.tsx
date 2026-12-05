// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: navigation.refresh }),
}));

import { RefreshOnFocus } from "./refresh-on-focus";

let container: HTMLDivElement;
let root: Root;

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
}

async function renderComponent() {
  await act(async () => {
    root.render(<RefreshOnFocus />);
  });
}

async function fireFocus() {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(300);
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-14T10:00:00.000Z"));
  navigation.refresh.mockReset();
  setHidden(false);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setHidden(false);
  vi.useRealTimers();
});

describe("RefreshOnFocus cooldown", () => {
  it("does not refresh on rapid focus events right after mount", async () => {
    await renderComponent();

    await fireFocus();
    await fireFocus();
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await fireFocus();

    expect(navigation.refresh).not.toHaveBeenCalled();
  });

  it("refreshes once after the cooldown, then cools down again", async () => {
    await renderComponent();

    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    await fireFocus();
    expect(navigation.refresh).toHaveBeenCalledTimes(1);

    // Rapid follow-up focus/visibility churn inside the new cooldown: no spam.
    await fireFocus();
    setHidden(true);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    setHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(300);
    });
    await fireFocus();
    expect(navigation.refresh).toHaveBeenCalledTimes(1);

    // After another full cooldown, focus refreshes exactly once more.
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    await fireFocus();
    expect(navigation.refresh).toHaveBeenCalledTimes(2);
  });
});
