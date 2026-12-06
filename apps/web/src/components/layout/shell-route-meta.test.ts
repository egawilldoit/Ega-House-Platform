import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import {
  COMMAND_ROUTES,
  SIDEBAR_ROUTES,
  UTILITY_ROUTES,
  getShellRouteMeta,
} from "./shell-route-meta";

test("keeps exactly the six primary workspace destinations in the command registry", () => {
  assert.deepEqual(
    COMMAND_ROUTES.map((route) => route.href),
    ["/today", "/tasks", "/tasks/projects", "/money", "/analytics", "/review"],
  );
  for (const route of COMMAND_ROUTES) {
    assert.equal(route.group, "primary");
  }
});

test("keeps Goals and Timer in the utility group", () => {
  assert.deepEqual(
    UTILITY_ROUTES.map((route) => route.href),
    ["/goals", "/timer"],
  );
  for (const route of UTILITY_ROUTES) {
    assert.equal(route.group, "utility");
    assert.equal(
      new Set<string>(COMMAND_ROUTES.map((primary) => primary.href)).has(route.href),
      false,
      `${route.href} must not re-enter the primary command group`,
    );
  }
});

test("includes Timer once in the shared sidebar navigation", () => {
  assert.deepEqual(
    SIDEBAR_ROUTES.map((route) => route.href),
    ["/today", "/tasks", "/tasks/projects", "/money", "/analytics", "/review", "/timer"],
  );
});

test("resolves utility page metadata and keeps both pages real deep links", () => {
  assert.equal(getShellRouteMeta("/goals").label, "Goals");
  assert.equal(getShellRouteMeta("/goals/deep-link").label, "Goals");
  assert.equal(getShellRouteMeta("/timer").label, "Timer");
  assert.equal(getShellRouteMeta("/timer/session/123").label, "Timer");

  const nextConfig = readFileSync(resolve(process.cwd(), "next.config.ts"), "utf8");
  // A config redirect would shadow the retained page and silently break goal
  // management, timer recovery, and every recorded deep link.
  assert.doesNotMatch(nextConfig, /source:\s*"\/goals"/);
  assert.doesNotMatch(nextConfig, /source:\s*"\/timer"/);
});
