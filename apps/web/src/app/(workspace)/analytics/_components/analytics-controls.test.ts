import { describe, expect, it } from "vitest";

import {
  normalizeAnalyticsRange,
  normalizeAnalyticsTab,
} from "./analytics-controls";

describe("analytics URL controls", () => {
  it("defaults to the work tab and money only for an exact ?tab=money", () => {
    expect(normalizeAnalyticsTab(undefined)).toBe("work");
    expect(normalizeAnalyticsTab("money")).toBe("money");
    expect(normalizeAnalyticsTab("overview")).toBe("work");
    expect(normalizeAnalyticsTab(["money"])).toBe("money");
  });

  it("validates ranges per domain with locked defaults", () => {
    expect(normalizeAnalyticsRange("work", undefined)).toBe("30D");
    expect(normalizeAnalyticsRange("work", "7D")).toBe("7D");
    expect(normalizeAnalyticsRange("work", "periods")).toBe("30D");
    expect(normalizeAnalyticsRange("money", undefined)).toBe("periods");
    expect(normalizeAnalyticsRange("money", "90D")).toBe("90D");
    expect(normalizeAnalyticsRange("money", "7D")).toBe("periods");
  });
});
