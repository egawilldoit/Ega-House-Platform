// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AnalyticsHeader } from "./analytics-header";

const routerPush = vi.fn();
let searchString = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
  useSearchParams: () => new URLSearchParams(searchString),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  routerPush.mockReset();
  searchString = "";
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function renderHeader(node: React.ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.trim() === text,
  );
}

describe("AnalyticsHeader canonical URL contract", () => {
  it("preserves actor while switching work ranges from a deep link", async () => {
    searchString = "tab=work&range=7d&actor=all";
    await renderHeader(<AnalyticsHeader tab="work" range="7d" mode="periods" />);

    expect(buttonByText("7D")?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      buttonByText("90D")?.click();
    });
    expect(routerPush).toHaveBeenCalledWith("/analytics?tab=work&range=90d&actor=all", {
      scroll: false,
    });
  });

  it("switching Work -> Money lands on mode=periods&range=6p defaults", async () => {
    searchString = "tab=work&range=90d&actor=all";
    await renderHeader(<AnalyticsHeader tab="work" range="90d" mode="periods" />);

    const moneyTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
      (tab) => tab.textContent?.trim() === "Money",
    );
    await act(async () => {
      moneyTab?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(routerPush).toHaveBeenCalledWith(
      "/analytics?tab=money&range=6p&actor=all&mode=periods",
      { scroll: false },
    );
  });

  it("switching money mode resets range to that mode's default", async () => {
    searchString = "tab=money&mode=periods&range=3p";
    await renderHeader(<AnalyticsHeader tab="money" range="3p" mode="periods" />);

    expect(buttonByText("3P")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByText("6P")).toBeTruthy();
    expect(buttonByText("30D")).toBeUndefined();

    await act(async () => {
      buttonByText("calendar")?.click();
    });
    expect(routerPush).toHaveBeenCalledWith("/analytics?tab=money&mode=calendar&range=30d", {
      scroll: false,
    });
  });

  it("switching money periods range keeps mode=periods", async () => {
    searchString = "tab=money&mode=periods&range=3p";
    await renderHeader(<AnalyticsHeader tab="money" range="3p" mode="periods" />);

    await act(async () => {
      buttonByText("6P")?.click();
    });
    expect(routerPush).toHaveBeenCalledWith("/analytics?tab=money&mode=periods&range=6p", {
      scroll: false,
    });
  });

  it("renders the actor toggle only on Work and pushes actor without clobbering range", async () => {
    searchString = "tab=work&range=7d&actor=owner";
    await renderHeader(
      <AnalyticsHeader tab="work" range="7d" mode="periods" actor="owner" />,
    );

    expect(buttonByText("My Focus")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByText("Include Agent")?.getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      buttonByText("Include Agent")?.click();
    });
    expect(routerPush).toHaveBeenCalledWith(
      "/analytics?tab=work&range=7d&actor=all",
      { scroll: false },
    );
  });

  it("does not render the actor toggle on Money", async () => {
    searchString = "tab=money&mode=periods&range=6p";
    await renderHeader(
      <AnalyticsHeader tab="money" range="6p" mode="periods" actor="all" />,
    );
    expect(buttonByText("My Focus")).toBeUndefined();
    expect(buttonByText("Include Agent")).toBeUndefined();
  });

  it("exposes exactly the Work and Money tabs with mode controls only on money", async () => {
    searchString = "tab=money&mode=calendar&range=ytd";
    await renderHeader(<AnalyticsHeader tab="money" range="ytd" mode="calendar" />);

    const tabEls = Array.from(container.querySelectorAll('[role="tab"]'));
    expect(tabEls.map((tab) => tab.textContent?.trim())).toEqual(["Work", "Money"]);
    // Tab semantics use aria-selected; aria-pressed (toggle-button state)
    // must never be emitted alongside role="tab".
    for (const tabEl of tabEls) {
      expect(tabEl.hasAttribute("aria-selected")).toBe(true);
      expect(tabEl.hasAttribute("aria-pressed")).toBe(false);
    }
    expect(buttonByText("YTD")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByText("periods")).toBeTruthy();
  });
});
