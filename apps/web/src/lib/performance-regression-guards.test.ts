import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

/**
 * Static performance regression guards (Wave 5). These pin the structural
 * wins from Waves 1–4 so future edits cannot silently reintroduce them:
 * per-surface 1s clocks, eager shell imports of heavy overlays, and
 * unmemoized client factories. Runtime behavior is covered by the dedicated
 * unit suites; these assertions only guard the wiring.
 */
describe("shared 1s clock wiring", () => {
  const clockSurfaces = [
    "src/components/timer/live-duration.tsx",
    "src/components/timer/floating-timer/floating-timer-chip.tsx",
    "src/components/timer/floating-timer/timer-popout-view.tsx",
    "src/components/layout/top-bar-timer-pill.tsx",
    "src/components/today/today-block-budget.tsx",
  ];

  it("every migrated surface subscribes to useSecondTick", () => {
    for (const file of clockSurfaces) {
      expect(read(file), file).toContain('from "@/lib/hooks/use-second-tick"');
    }
  });

  it("no migrated surface owns a raw 1000ms interval again", () => {
    for (const file of clockSurfaces) {
      // Slow cadences (e.g. the block-budget 15s idle tick) are fine; a raw
      // 1s interval would fork the shared clock back into competing timers.
      expect(read(file), file).not.toMatch(/,\s*1_?000\s*\)/);
    }
  });
});

describe("lazy overlay boundaries", () => {
  it("keeps the command palette code-split out of the shortcut shell", () => {
    const shortcuts = read("src/components/layout/workspace-keyboard-shortcuts.tsx");
    expect(shortcuts).toContain('import("./command-palette")');
    expect(shortcuts).toContain("ssr: false");
    expect(shortcuts).not.toMatch(
      /import\s+\{[^}]*\bCommandPalette\b[^}]*\}\s+from\s+"\.\/command-palette"/,
    );
  });

  it("keeps the quick-task panel code-split out of the unified sheet shell", () => {
    const sheet = read("src/components/create/unified-create-sheet.tsx");
    expect(sheet).toContain('import("@/components/tasks/quick-task-sheet")');
    expect(sheet).not.toMatch(
      /import\s+\{[^}]*\bQuickTaskSheetPanel\b[^}]*\}\s+from\s+"@\/components\/tasks\/quick-task-sheet"/,
    );
    // The always-mounted controller must not statically pull the panel in.
    const controllers = read("src/components/layout/global-quick-action-controllers.tsx");
    expect(controllers).not.toContain("quick-task-sheet");
  });

  it("keeps the quick-notes panel behind a dynamic gate in the launcher", () => {
    const launcher = read("src/components/quick-notes/quick-notes-launcher.tsx");
    expect(launcher).toContain('import("./quick-notes-panel")');
    expect(launcher).toContain("ssr: false");
    expect(launcher).not.toContain('from "./quick-notes-editor"');
  });

  it("keeps the task drawer host behind its lazy wrapper", () => {
    const wrapper = read("src/components/tasks/drawer/task-drawer-host-lazy.tsx");
    expect(wrapper).toContain('import("./task-drawer-host")');
    expect(wrapper).toContain("ssr: false");
  });
});
