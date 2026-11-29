import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const page = readFileSync(
  resolve(process.cwd(), "src/app/(workspace)/timer/page.tsx"),
  "utf8",
);

describe("Timer — compact header", () => {
  it("renders one Timer title row with Export CSV", () => {
    expect(page).toContain("Timer");
    expect(page).toContain("Export CSV");
    expect(page).toContain("app-page-header");
    expect(page).toContain("app-page-title");
  });

  it("offers manual session logging beside Export CSV", () => {
    expect(page).toContain("ManualSessionDialog");
    expect(page).toContain("createManualSessionAction");
    expect(page).toContain("todayDate={model.todayDate}");
  });

  it("drops the duplicate Open Today link", () => {
    expect(page).not.toContain("Open Today");
    expect(page).not.toContain('href="/today"');
    expect(page).not.toMatch(/import Link from "next\/link"/);
  });

  it("drops the filler description and shared eyebrow", () => {
    expect(page).not.toContain("Track focused work and review your recent sessions.");
    expect(page).not.toContain("WorkspacePageHeader");
    expect(page).not.toContain("app-page-eyebrow");
  });
});

describe("Timer — active timer stack", () => {
  it("imports LiveDuration in the active timer stack", () => {
    const activeDisplay = readFileSync(
      resolve(process.cwd(), "src/components/timer/active-timer-display.tsx"),
      "utf8",
    );
    expect(activeDisplay).toContain("LiveDuration");
  });
});
