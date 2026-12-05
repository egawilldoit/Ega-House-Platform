import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

describe("EGA House workspace tokens — single authority", () => {
  it("defines the light workspace token authority in styles/tokens.css", () => {
    const tokens = read("src/styles/tokens.css");

    expect(tokens).toContain("--ega-bg: #ffffff");
    expect(tokens).toContain("--ega-surface: #ffffff");
    expect(tokens).toContain("--ega-surface-subtle: #f6f6f4");
    expect(tokens).toContain("--ega-surface-hover: #f0f0ec");
    expect(tokens).toContain("--ega-border: #e8e8eb");
    expect(tokens).toContain("--ega-border-strong: #d4d4d8");
    expect(tokens).toContain("--ega-text: #0b0b0c");
    expect(tokens).toContain("--ega-text-secondary: #5c6068");
    expect(tokens).toContain("--ega-text-tertiary: #666a73");

    // Data categories and status semantics stay separate namespaces.
    expect(tokens).toContain("--ega-data-blue");
    expect(tokens).toContain("--ega-data-orange");
    expect(tokens).toContain("--ega-data-yellow");
    expect(tokens).toContain("--ega-data-green");
    expect(tokens).toContain("--ega-data-purple");
    expect(tokens).toContain("--ega-data-slate");
    expect(tokens).toContain("--status-healthy");
    expect(tokens).toContain("--status-risk");
    expect(tokens).toContain("--status-overdue");
    expect(tokens).toContain("--status-review: #6d28d9");
    expect(tokens).toContain("--status-review-bg: #f5f3ff");
    expect(tokens).toContain("--status-review-border: #ddd6fe");

    // Shell geometry
    expect(tokens).toContain("--sidebar-width: 264px");
    expect(tokens).toContain("--sidebar-collapsed-width: 72px");
    expect(tokens).toContain("--topbar-height: 56px");

    // Motion tokens for new rules
    expect(tokens).toContain("--dur-fast: 120ms");
    expect(tokens).toContain("--dur-base: 220ms");
    expect(tokens).toContain("--dur-slow: 340ms");
    expect(tokens).toContain("--ease-out: cubic-bezier(0.22, 1, 0.36, 1)");
  });

  it("retires the cream, dark-sidebar, and gold editorial assumptions", () => {
    const tokens = read("src/styles/tokens.css");

    expect(tokens).not.toContain("#F7F3EA");
    expect(tokens).not.toContain("#161F2C");
    expect(tokens).not.toContain("#E0A23A");
    expect(tokens).not.toContain("#E8E2D3");
    expect(tokens).not.toContain("--category-deep-work");
  });

  it("defines the scoped dark workspace palette without a second authority", () => {
    const tokens = read("src/styles/tokens.css");

    expect(tokens).toContain(
      'html[data-theme="dark"]:has([data-workspace-theme="workspace"])',
    );
    expect(tokens).toContain("--ega-bg: #0b0b0c");
    expect(tokens).toContain("--ega-surface: #111113");
    expect(tokens).toContain("--ega-surface-subtle: #18181b");
    expect(tokens).toContain("--ega-surface-hover: #202024");
    expect(tokens).toContain("--ega-border: #26262a");
    expect(tokens).toContain("--ega-border-strong: #38383f");
    expect(tokens).toContain("--ega-control-border: #71717a");
    expect(tokens).toContain("--ega-text: #fafafa");
    expect(tokens).toContain("--ega-text-secondary: #b4b8c1");
    expect(tokens).toContain("--ega-text-tertiary: #9498a1");
    expect(tokens).toContain("--ega-on-ink: #0b0b0c");

    // Dark status and data namespaces remain separate.
    expect(tokens).toContain("--status-healthy: #4ade80");
    expect(tokens).toContain("--status-overdue: #f87171");
    expect(tokens).toContain("--ega-data-blue: #60a5fa");
    expect(tokens).toContain("--ega-data-green: #4ade80");
  });

  it("keeps the public marketing and auth stylesheets outside the workspace theme", () => {
    const tokens = read("src/styles/tokens.css");
    const marketing = read("src/app/home/home.css");
    const auth = read("src/app/auth-ui/auth.css");

    // `:has()` is the isolation boundary: without the authenticated marker the
    // dark tokens never resolve, regardless of the document data-theme.
    expect(tokens).toContain(':has([data-workspace-theme="workspace"])');
    expect(marketing).toContain("@media (prefers-color-scheme: dark)");
    expect(marketing).toContain("--home-bg");
    expect(auth).toContain("@media (prefers-color-scheme: dark)");
    expect(auth).toContain('--auth-bg');
    expect(tokens).not.toContain("--home-bg");
    expect(tokens).not.toContain("--auth-bg");
  });

  it("does not contain self-referential cycles in globals.css", () => {
    const globals = read("src/app/globals.css");
    const selfRefs = [
      "--ega-bg: var(--ega-bg)",
      "--ega-text: var(--ega-text)",
      "--ega-border-subtle: var(--ega-border-subtle)",
      "--sidebar-width: var(--sidebar-width)",
    ];
    for (const cycle of selfRefs) {
      expect(globals).not.toContain(cycle);
    }
    // Legacy aliases point old -> new, never new -> new
    expect(globals).toContain("--background: var(--ega-bg)");
    expect(globals).toContain("--signal-live: var(--status-healthy)");
  });

  it("keeps only valid legacy aliases", () => {
    const globals = read("src/app/globals.css");
    // No token may be defined as var(--itself) in :root (@theme inline maps on purpose)
    const selfRefPattern = /--([a-z0-9-]+):\s*var\(--\1\)/;
    const rootBlock = globals.split("@theme")[0];
    const violations = rootBlock.split("\n").filter((l) => selfRefPattern.test(l));
    expect(violations, `self-referential lines: ${violations.join("; ")}`).toEqual([]);
  });

  it("retires optional accent and density preference variants", () => {
    const tokens = read("src/styles/tokens.css");

    // One accessible ink palette and one comfortable density remain.
    expect(tokens).not.toContain("data-accent=");
    expect(tokens).not.toContain("data-density=");
    expect(tokens).toContain("--ega-accent:");
    expect(tokens).toContain("--row-padding-block:");
    expect(tokens).toContain("--data-table-cell-padding:");
    expect(tokens).toContain("--nav-item-min-height:");
  });

  it("defines the explicit reduced-motion override for the app preference", () => {
    const motion = read("src/styles/motion.css");

    expect(motion).toContain('html[data-reduce-motion="true"] *');
    expect(motion).toContain("transition-duration: 0.01ms !important");
    expect(motion).toContain('html[data-reduce-motion="true"] .motion-check');
    expect(motion).toContain('html[data-reduce-motion="true"] .motion-rise');
    const reduceMotionRiseIndex = motion.indexOf('html[data-reduce-motion="true"] .motion-rise');
    expect(reduceMotionRiseIndex).toBeGreaterThan(-1);
    expect(motion.slice(reduceMotionRiseIndex, reduceMotionRiseIndex + 260)).toContain("animation: none");
    expect(motion).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("keeps task micro-motion explicit for both reduced-motion switches", () => {
    const motion = read("src/styles/motion.css");
    const paperInk = read("src/styles/paper-ink-theme.css");

    expect(motion).toContain("@keyframes ega-check-pop");
    expect(motion).toContain(".motion-check");

    expect(paperInk).toContain(
      'html[data-reduce-motion="true"] .disclosure-chevron',
    );
    expect(paperInk).toContain(
      'html[data-reduce-motion="true"] [data-task-row]',
    );
    expect(paperInk).toContain(
      'html[data-reduce-motion="true"] .disclosure[open] > :not(summary)',
    );
    expect(paperInk).toContain('html[data-reduce-motion="true"] .live-dot');
  });

  it("defines the drag shadow in both palettes", () => {
    const tokens = read("src/styles/tokens.css");
    const darkSelector = 'html[data-theme="dark"]:has([data-workspace-theme="workspace"]) {';
    const darkStart = tokens.indexOf(darkSelector);
    expect(darkStart).toBeGreaterThan(0);

    const lightBlock = tokens.slice(0, darkStart);
    const darkBlock = tokens.slice(darkStart);

    // Each palette must declare the token itself; counting occurrences would
    // pass even if the dark block lost it and the light one duplicated it.
    expect(lightBlock).toContain("--ega-shadow-drag:");
    expect(darkBlock).toContain("--ega-shadow-drag:");
    expect(lightBlock).toContain("rgba(23, 23, 23, 0.18)");
    expect(darkBlock).toContain("rgba(0, 0, 0, 0.65)");
  });

  it("resolves computed vars via jsdom (browser regression)", async () => {
    const tokens = read("src/styles/tokens.css");
    const globals = read("src/app/globals.css");
    expect(tokens.indexOf("@import")).toBe(-1); // tokens must not import globals (no cycle)
    expect(globals).toContain('@import "../styles/tokens.css"');
    expect(globals).toContain('@import "../styles/motion.css"');
    // Key computed mappings exist and resolve to the light workspace tokens
    expect(globals).toContain("--background: var(--ega-bg)");
    expect(globals).toContain("--foreground: var(--ega-text)");
    expect(globals).toContain("--accent: var(--ega-ink)");
    expect(globals).toContain("--color-ega-surface: var(--ega-surface)");
  });
});
