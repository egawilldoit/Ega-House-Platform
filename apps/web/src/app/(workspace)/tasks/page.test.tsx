import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const PAGE_PATH = resolve(import.meta.dirname, "./page.tsx");

function source() {
  return readFileSync(PAGE_PATH, "utf-8");
}

test("tasks page uses the compact one-row header without the shared eyebrow shell", () => {
  const page = source();

  assert.match(page, /data-shell-page-title/, "The page title must stay keyboard-focusable");
  assert.match(page, /app-page-actions/, "The header keeps a compact actions slot");
  assert.doesNotMatch(page, /TasksWorkspaceShell/, "The eyebrow shell is retired here");
  assert.doesNotMatch(page, /app-page-eyebrow/, "No TASKS eyebrow is rendered");
});

test("tasks page drops the filler subtitle and duplicate Projects button", () => {
  const page = source();

  assert.doesNotMatch(
    page,
    /Find, organize, and move your work forward\./,
    "The filler subtitle is removed",
  );
  assert.doesNotMatch(
    page,
    /href="\/tasks\/projects"/,
    "Projects already lives in the sidebar",
  );
  assert.doesNotMatch(page, /FolderKanban/, "The duplicate Projects icon is removed");
});

test("tasks page keeps the primary New task action", () => {
  const header = source().match(/<header\b[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? "";
  const action = header.match(/<TasksNewTaskButton\b[^>]*\/>/)?.[0] ?? "";

  assert.match(action, /\btestId="tasks-new-task"/, "New task remains the header action");
  assert.match(action, /\bshortcutOwnerId=\{user\?\.id\}/, "N uses the signed-in user's preference");
});

test("tasks page centers the Tasks/Backlog switch in the header row", () => {
  const page = source();
  const header = page.match(/<header\b[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? "";

  assert.match(page, /app-page-header/);
  assert.match(header, /<TasksModeSwitch\b/, "The mode switch lives in app-page-header");
  assert.match(header, /justify-self-center/, "The switch is centered in the header");
  assert.match(header, /justify-self-end/, "The new-task action is right aligned");
  assert.doesNotMatch(header, /<Card\b/, "The switch is not inside the Card");
});
