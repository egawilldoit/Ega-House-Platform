import assert from "node:assert/strict";
import test from "node:test";

import { parseWidgetDeepLink, timerStopSessionId } from "../src/lib/deep-link";

test("egahouse://timer?continue=1 parses as a continue-timer link", () => {
  assert.deepEqual(
    parseWidgetDeepLink({
      hostname: "timer",
      path: "",
      queryParams: { continue: "1" },
    }),
    { kind: "continue-timer" },
  );
  assert.deepEqual(
    parseWidgetDeepLink({
      hostname: null,
      path: "/timer",
      queryParams: { continue: ["1"] },
    }),
    { kind: "continue-timer" },
  );
});

test("stopSessionId still owns its link and other timer links stay open-timer", () => {
  assert.equal(
    parseWidgetDeepLink({
      hostname: "timer",
      path: "",
      queryParams: { stopSessionId: "session-1", continue: "1" },
    }),
    null,
  );
  assert.equal(
    timerStopSessionId({
      hostname: "timer",
      path: "",
      queryParams: { stopSessionId: "session-1", continue: "1" },
    }),
    "session-1",
  );
  assert.deepEqual(
    parseWidgetDeepLink({
      hostname: "timer",
      path: "",
      queryParams: { continue: "0" },
    }),
    { kind: "open-timer" },
  );
  assert.deepEqual(parseWidgetDeepLink({ hostname: "timer", path: "" }), {
    kind: "open-timer",
  });
});
