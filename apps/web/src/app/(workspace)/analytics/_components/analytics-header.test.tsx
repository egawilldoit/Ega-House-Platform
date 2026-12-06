// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AnalyticsHeader } from "./analytics-header";

const routerPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
  useSearchParams: () => new URLSearchParams("tab=money&range=periods"),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  routerPush.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("AnalyticsHeader", () => {
  it("marks the active money range and pushes range changes to the URL", async () => {
    await act(async () => {
      root.render(<AnalyticsHeader tab="money" range="periods" />);
    });

    const periods = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Periods",
    );
    expect(periods?.getAttribute("aria-pressed")).toBe("true");

    const ninetyDays = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "90D",
    );
    await act(async () => {
      ninetyDays?.click();
    });
    expect(routerPush).toHaveBeenCalledWith("/analytics?tab=money&range=90D", {
      scroll: false,
    });
  });

  it("exposes exactly the Work and Money tabs", async () => {
    await act(async () => {
      root.render(<AnalyticsHeader tab="work" range="30D" />);
    });
    const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map(
      (tab) => tab.textContent?.trim(),
    );
    expect(tabs).toEqual(["Work", "Money"]);
  });
});
