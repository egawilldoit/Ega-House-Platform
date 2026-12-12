// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BarTrendChart } from "./BarTrendChart";
import { CapComparisonBars } from "./CapComparisonBars";
import { CHART_COLORS } from "./chart-colors";
import { LineAreaChart } from "./LineAreaChart";
import { ProportionalStrip } from "./ProportionalStrip";
import { TimingHeatmap, getTimingHeatmapLevel } from "./TimingHeatmap";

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

async function render(node: React.ReactNode) {
  await act(async () => root.render(node));
}

async function focusAndSettle(element: HTMLElement) {
  await act(async () => {
    element.focus();
    await new Promise((resolve) => setTimeout(resolve, 250));
  });
}

function tooltipText(): string | null {
  return document.body.querySelector('[role="tooltip"]')?.textContent ?? null;
}

describe("analytics chart primitives", () => {
  it("renders empty, single-point, and dense bar trends with overlay drilldown buttons and focus tooltips", async () => {
    await render(<BarTrendChart data={[]} />);
    expect(container.textContent).toContain("No data for this period.");

    const onSelect = vi.fn();
    await render(<BarTrendChart data={[{ label: "Mon", value: 2 }]} onSelect={onSelect} />);
    const single = container.querySelector<HTMLButtonElement>('button[aria-label^="Mon"]');
    expect(single).not.toBeNull();
    // Interactive controls must not live inside an atomic role="img".
    expect(container.querySelector('[role="img"] button')).toBeNull();
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");

    await focusAndSettle(single!);
    expect(tooltipText()).toContain("Mon: 2");
    // Regression: trigger sizing classes must not leak onto the portal.
    const tooltipEl = document.body.querySelector('[role="tooltip"]');
    expect(tooltipEl?.className).not.toContain("h-full");
    expect(tooltipEl?.className).not.toContain("w-full");
    // Axis labels are HTML, never SVG <text> inside the stretched SVG.
    expect(container.querySelectorAll("svg text")).toHaveLength(0);

    await act(async () => {
      single!.click();
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toEqual({ label: "Mon", value: 2 });

    const dense = Array.from({ length: 90 }, (_, i) => ({ label: `D${i}`, value: i % 7 }));
    await render(<BarTrendChart data={dense} onSelect={() => undefined} />);
    expect(container.querySelectorAll("button[aria-label]")).toHaveLength(90);
  });

  it("pins the dashed reference line at the expected plot coordinate", async () => {
    // PLOT_TOP=12, plotHeight=180, safeMax=max(10, 5)=10 → refY = 12+180-90 = 102.
    await render(
      <BarTrendChart data={[{ label: "Mon", value: 10 }]} referenceValue={5} />,
    );
    const referenceLine = Array.from(container.querySelectorAll("line")).find(
      (line) => line.getAttribute("stroke-dasharray"),
    );
    expect(referenceLine).toBeTruthy();
    expect(referenceLine?.getAttribute("y1")).toBe("102");
    expect(referenceLine?.getAttribute("y2")).toBe("102");
    expect(referenceLine?.getAttribute("y1")).not.toBe("0");
  });

  it("renders a single-point line chart with overlay buttons and no NaN geometry", async () => {
    await render(<LineAreaChart data={[]} />);
    expect(container.textContent).toContain("No data for this period.");

    const onSelect = vi.fn();
    await render(<LineAreaChart data={[{ label: "Only", value: 3 }]} onSelect={onSelect} />);
    expect(container.innerHTML).not.toContain("NaN");
    const point = container.querySelector<HTMLButtonElement>('button[aria-label^="Only"]');
    expect(point).not.toBeNull();
    await focusAndSettle(point!);
    expect(tooltipText()).toContain("Only: 3");
    await act(async () => {
      point!.click();
    });
    expect(onSelect).toHaveBeenCalledTimes(1);

    const dense = Array.from({ length: 60 }, (_, i) => ({ label: `P${i}`, value: i }));
    await render(<LineAreaChart data={dense} onSelect={() => undefined} />);
    expect(container.querySelectorAll("button[aria-label]")).toHaveLength(60);
  });

  it("keeps the timing heatmap on a fixed scale with overlay buttons and focus tooltips", async () => {
    expect(getTimingHeatmapLevel(0)).toBe(0);
    expect(getTimingHeatmapLevel(10)).toBe(1);
    expect(getTimingHeatmapLevel(31)).toBe(2);
    expect(getTimingHeatmapLevel(100)).toBe(3);
    expect(getTimingHeatmapLevel(999)).toBe(4);

    await render(<TimingHeatmap cells={[]} />);
    expect(container.textContent).toContain("No timing data for this period.");
    expect(container.querySelectorAll("svg rect")).toHaveLength(7 * 24);
    // Day/hour labels are HTML, never SVG <text> in the stretched SVG.
    expect(container.querySelectorAll("svg text")).toHaveLength(0);
    expect(container.querySelectorAll("button[aria-label]")).toHaveLength(7 * 24);
    expect(container.querySelector('[role="img"] button')).toBeNull();

    const onSelect = vi.fn();
    await render(
      <TimingHeatmap cells={[{ dayOfWeek: 0, hour: 9, value: 45 }]} onSelect={onSelect} />,
    );
    const cell = container.querySelector<HTMLButtonElement>('button[aria-label^="Mon 09"]');
    expect(cell).not.toBeNull();
    await focusAndSettle(cell!);
    expect(tooltipText()).toContain("Mon 09:00");
    await act(async () => {
      cell!.click();
    });
    expect(onSelect).toHaveBeenCalledWith({ dayOfWeek: 0, hour: 9, value: 45 });
  });

  it("flags over-cap rows with SVG marks and activates them as native buttons", async () => {
    await render(<CapComparisonBars rows={[]} />);
    expect(container.textContent).toContain("No data for this period.");

    const onSelect = vi.fn();
    await render(
      <CapComparisonBars
        rows={[{ id: "food", label: "Food", actual: 120, cap: 100 }]}
        onSelect={onSelect}
      />,
    );
    expect(container.textContent).toContain("over");
    // Visual mark is a real SVG rect (warm accent over cap), not a CSS width.
    const overRect = Array.from(container.querySelectorAll("svg rect")).find(
      (rect) => rect.getAttribute("fill") === CHART_COLORS.warm,
    );
    expect(overRect).toBeTruthy();
    expect(container.querySelector("svg line")).not.toBeNull();
    const button = container.querySelector<HTMLButtonElement>('button[aria-label^="Food"]');
    expect(button).not.toBeNull();
    await act(async () => {
      button!.click();
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("renders proportional SVG segments with exact percentages and overlay buttons", async () => {
    await render(<ProportionalStrip segments={[{ id: "x", label: "X", value: 0 }]} />);
    expect(container.textContent).toContain("No data for this period.");

    const onSelect = vi.fn();
    await render(
      <ProportionalStrip
        segments={[
          { id: "need", label: "Need", value: 75 },
          { id: "want", label: "Want", value: 25 },
        ]}
        onSelect={onSelect}
      />,
    );
    expect(container.textContent).toContain("75.0%");
    expect(container.textContent).toContain("25.0%");
    // Segment marks are SVG rects, not CSS-width divs.
    expect(container.querySelectorAll("svg rect")).toHaveLength(3);
    expect(container.querySelector('[role="img"] button')).toBeNull();
    const button = container.querySelector<HTMLButtonElement>('button[aria-label^="Need"]');
    expect(button).not.toBeNull();
    await focusAndSettle(button!);
    expect(tooltipText()).toContain("Need: 75.0%");
    await act(async () => {
      button!.click();
    });
    expect(onSelect).toHaveBeenCalledWith({ id: "need", label: "Need", value: 75 });
  });
});
