import assert from "node:assert/strict";
import test from "node:test";

import { parseWidgetDeepLink, timerStopSessionId } from "../src/lib/deep-link";

test("egahouse://timer parses the route from the hostname", () => {
  assert.equal(
    timerStopSessionId({
      hostname: "timer",
      path: "",
      queryParams: { stopSessionId: "session-1" },
    }),
    "session-1",
  );
});

test("egahouse:///timer parses the route from the path", () => {
  assert.equal(
    timerStopSessionId({
      hostname: null,
      path: "/timer",
      queryParams: { stopSessionId: "session-2" },
    }),
    "session-2",
  );
});

test("other routes or a missing session id are ignored", () => {
  assert.equal(
    timerStopSessionId({ hostname: "tasks", path: "", queryParams: { stopSessionId: "x" } }),
    null,
  );
  assert.equal(timerStopSessionId({ hostname: "timer", path: "", queryParams: {} }), null);
  assert.equal(
    timerStopSessionId({ hostname: "timer", path: "", queryParams: { stopSessionId: "" } }),
    null,
  );
});

test("widget tasks links open Tasks in both slash forms", () => {
  assert.deepEqual(parseWidgetDeepLink({ hostname: "tasks", path: "" }), {
    kind: "open-tasks",
  });
  assert.deepEqual(parseWidgetDeepLink({ hostname: null, path: "/tasks" }), {
    kind: "open-tasks",
  });
});

test("widget create links accept a path segment or an action query", () => {
  assert.deepEqual(parseWidgetDeepLink({ hostname: "tasks", path: "new" }), {
    kind: "create-task",
  });
  assert.deepEqual(parseWidgetDeepLink({ hostname: null, path: "/tasks/new" }), {
    kind: "create-task",
  });
  assert.deepEqual(
    parseWidgetDeepLink({ hostname: "tasks", path: "", queryParams: { action: "new" } }),
    { kind: "create-task" },
  );
  assert.deepEqual(parseWidgetDeepLink({ hostname: "notes", path: "new" }), {
    kind: "create-note",
  });
  assert.deepEqual(
    parseWidgetDeepLink({ hostname: "notes", path: "", queryParams: { action: "new" } }),
    { kind: "create-note" },
  );
});

test("widget timer links open Timer unless a stop session owns the link", () => {
  assert.deepEqual(parseWidgetDeepLink({ hostname: "timer", path: "" }), {
    kind: "open-timer",
  });
  assert.deepEqual(parseWidgetDeepLink({ hostname: null, path: "/timer" }), {
    kind: "open-timer",
  });
  assert.equal(
    parseWidgetDeepLink({
      hostname: "timer",
      path: "",
      queryParams: { stopSessionId: "session-1" },
    }),
    null,
  );
});

test("unrelated widget routes are ignored", () => {
  assert.equal(parseWidgetDeepLink({ hostname: "notes", path: "" }), null);
  assert.equal(parseWidgetDeepLink({ hostname: "settings", path: "" }), null);
  assert.equal(parseWidgetDeepLink({ hostname: null, path: "/" }), null);
  assert.equal(parseWidgetDeepLink({}), null);
});
