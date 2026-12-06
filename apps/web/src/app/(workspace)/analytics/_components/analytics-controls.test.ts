import { describe, expect, it } from "vitest";

import {
  normalizeAnalyticsRange,
  normalizeAnalyticsTab,
  normalizeMoneyMode,
  normalizeMoneyRange,
  normalizeWorkActor,
  normalizeWorkRange,
} from "./analytics-controls";

describe("analytics canonical URL contract", () => {
  it("defaults deep links with no params to work / 30d / owner", () => {
    const params = new URLSearchParams("");
    expect(normalizeAnalyticsTab(params.get("tab") ?? undefined)).toBe("work");
    expect(normalizeWorkRange(params.get("range") ?? undefined)).toBe("30d");
    expect(normalizeWorkActor(params.get("actor") ?? undefined)).toBe("owner");
    expect(normalizeMoneyMode(params.get("mode") ?? undefined)).toBe("periods");
    expect(normalizeMoneyRange("periods", params.get("range") ?? undefined)).toBe("6p");
  });

  it("parses canonical work deep links and rejects cross-domain values", () => {
    const params = new URLSearchParams("tab=work&range=7d&actor=all");
    expect(normalizeAnalyticsTab(params.get("tab") ?? undefined)).toBe("work");
    expect(normalizeWorkRange(params.get("range") ?? undefined)).toBe("7d");
    expect(normalizeWorkActor(params.get("actor") ?? undefined)).toBe("all");
    // Money-only values are not valid work ranges (and vice versa).
    expect(normalizeWorkRange("6p")).toBe("30d");
    expect(normalizeWorkActor("agent")).toBe("owner");
    expect(normalizeAnalyticsRange("work", "periods", "ytd")).toBe("ytd");
  });

  it("parses canonical money deep links per mode", () => {
    const periods = new URLSearchParams("tab=money&mode=periods&range=3p");
    expect(normalizeAnalyticsTab(periods.get("tab") ?? undefined)).toBe("money");
    expect(normalizeMoneyMode(periods.get("mode") ?? undefined)).toBe("periods");
    expect(normalizeMoneyRange("periods", periods.get("range") ?? undefined)).toBe("3p");

    const calendar = new URLSearchParams("tab=money&mode=calendar&range=90d");
    expect(normalizeMoneyMode(calendar.get("mode") ?? undefined)).toBe("calendar");
    expect(normalizeMoneyRange("calendar", calendar.get("range") ?? undefined)).toBe("90d");
  });

  it("falls back to mode defaults for invalid or cross-mode money ranges", () => {
    expect(normalizeMoneyRange("periods", "30d")).toBe("6p");
    expect(normalizeMoneyRange("periods", undefined)).toBe("6p");
    expect(normalizeMoneyRange("calendar", "3p")).toBe("30d");
    expect(normalizeMoneyRange("calendar", undefined)).toBe("30d");
    expect(normalizeMoneyMode("weekly")).toBe("periods");
    expect(normalizeAnalyticsRange("money", "calendar", "ytd")).toBe("ytd");
    expect(normalizeAnalyticsRange("money", "periods", "6p")).toBe("6p");
  });
});
