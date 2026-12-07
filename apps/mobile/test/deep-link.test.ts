import assert from "node:assert/strict";
import test from "node:test";

import { timerStopSessionId } from "../src/lib/deep-link";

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
