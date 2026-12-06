// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildMoneyAnalyticsReport, resolveMoneyWindow } from "@ega/application/analytics/money-report";
import type { MoneyAnalyticsData } from "@ega/application/analytics/ports";
import { formatMad } from "../../money/_components/money-format";
import { MoneyAnalyticsView } from "./money-analytics-view";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../actions", () => ({ fetchMoneyDrilldownAction: mocks.fetch }));

const storageKey = "ega.analytics.money.hideAmounts";
const movement = {
  id: "expense", bookingDate: "2026-06-15", kind: "expense", direction: "out",
  amountMinor: 12345, currency: "MAD", category: "coffee", itemLabel: null, merchant: "Cafe",
  needVsWant: "want", paymentMethod: "cash", purpose: "flexible", countsInDaily: true,
  periodId: "june", deletedAtIso: null,
} as const;
const data: MoneyAnalyticsData = {
  periods: [{
    id: "june", startDate: "2026-06-01", endDate: "2026-06-30", activeDate: "2026-06-15",
    timezone: "UTC", lifecycle: "tracking", initialization: "initialized", openingMovementId: null,
  }],
  movements: [movement], truncated: false, budgetPlans: [], dayCloses: [],
  coffeeVisits: [], coffeeVisitLines: [], obligations: [],
};

function report(range: "6p" | "30d" | "90d", input = data) {
  return buildMoneyAnalyticsReport(input, resolveMoneyWindow({
    mode: range === "6p" ? "periods" : "calendar", range, timezone: "UTC", now: new Date("2026-06-15T12:00:00Z"),
  }));
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  mocks.fetch.mockResolvedValue({ ok: true, slice: { rows: [{ ...movement, merchant: "Drawer Cafe" }], hasMore: true } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.resetAllMocks();
});

function findButton(label: RegExp) {
  const button = Array.from(container.querySelectorAll("button")).find((item) => label.test(item.getAttribute("aria-label") ?? item.textContent ?? ""));
  if (!button) throw new Error(`Missing button ${label}`);
  return button;
}
async function press(button: HTMLButtonElement) {
  await act(async () => { button.focus(); button.click(); });
}
async function escape() {
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
}

it.each([
  [{ ...data, periods: [] }, "Initialize a Money period to unlock period analytics."],
  [{ ...data, truncated: true }, "This range exceeds the analytics row limit"],
] as const)("renders report availability notices", async (input, notice) => {
  await act(async () => root.render(<MoneyAnalyticsView report={report("6p", input)} />));
  expect(container.textContent).toContain(notice);
});

it.each([
  ["6p", /^Jun 1 – Jun 30:/, { kind: "period", periodId: "june" }],
  ["30d", /^Jun 15:/, { kind: "day", localDate: "2026-06-15" }],
  ["90d", /^Jun 15:/, { kind: "week", weekStart: "2026-06-15" }],
] as const)("renders all three layers and drills into %s bars", async (range, bar, drilldown) => {
  await act(async () => root.render(<MoneyAnalyticsView report={report(range)} />));
  for (const heading of ["Net Cashflow", "Cashflow & Daily Burn", "Coffee Habit Tracker", "Fixed Obligations Load"]) {
    expect(container.textContent).toContain(heading);
  }
  const opener = findButton(bar);
  await press(opener);
  expect(mocks.fetch).toHaveBeenCalledWith({ mode: range === "6p" ? "periods" : "calendar", range, drilldown });
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Drawer Cafe");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Showing 1 movements");
  await escape();
  expect(document.querySelector("[role=dialog]")).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(opener));
});

it("masks the KPI, chart labels, category and merchant amounts, and portal rows", async () => {
  await act(async () => root.render(<MoneyAnalyticsView report={report("6p")} />));
  expect(container.textContent).toContain(formatMad(-12345));
  const bar = findButton(/^Jun 1 – Jun 30:/);
  expect(bar.getAttribute("aria-label")).toContain(formatMad(12345));
  await press(findButton(/^Hide amounts$/));
  expect(localStorage.getItem(storageKey)).toBe("true");
  expect(container.innerHTML).not.toContain(formatMad(12345));
  expect(container.textContent).not.toContain(formatMad(-12345));
  expect(bar.getAttribute("aria-label")).toContain("•");

  await press(findButton(/^coffee:/));
  expect(mocks.fetch).toHaveBeenLastCalledWith({ mode: "periods", range: "6p", drilldown: { kind: "category", category: "coffee" } });
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("•");
  expect(document.querySelector("[role=dialog]")?.textContent).not.toContain(formatMad(-12345));
  await escape();
  await press(findButton(/^Cafe/));
  expect(mocks.fetch).toHaveBeenLastCalledWith({ mode: "periods", range: "6p", drilldown: { kind: "merchant", label: "Cafe" } });
  await escape();

  await act(async () => root.render(null));
  await act(async () => root.render(<MoneyAnalyticsView report={report("6p")} />));
  await press(findButton(/^Show amounts$/));
  expect(localStorage.getItem(storageKey)).toBe("false");
  expect(container.textContent).toContain(formatMad(-12345));
});

it("ignores a late ledger response after closing and opening another drilldown", async () => {
  let complete: ((value: unknown) => void) | undefined;
  mocks.fetch.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
  await act(async () => root.render(<MoneyAnalyticsView report={report("6p")} />));
  await press(findButton(/^coffee:/));
  expect(document.querySelector("[role=status]")?.textContent).toContain("Loading movements");
  await escape();

  await press(findButton(/^Cafe/));
  await act(async () => complete?.({ ok: true, slice: { rows: [], hasMore: false } }));
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Drawer Cafe");
});
