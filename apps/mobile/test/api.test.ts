import assert from "node:assert/strict";
import test from "node:test";

import { EgaApiError, handleAuthError, unwrapApiResult } from "../src/lib/api";

function captureApiError(run: () => void): EgaApiError {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof EgaApiError, "expected an EgaApiError");
    return error;
  }
  assert.fail("expected the call to throw");
}

test("unwrapApiResult returns data for an ok result", () => {
  assert.deepEqual(unwrapApiResult({ ok: true, data: { id: "task-1" } }), { id: "task-1" });
});

test("unwrapApiResult throws a typed EgaApiError for an error envelope", () => {
  const error = captureApiError(() =>
    unwrapApiResult({
      ok: false,
      error: { code: "VALIDATION", message: "Title is required.", status: 400 },
    }),
  );

  assert.equal(error.name, "EgaApiError");
  assert.equal(error.code, "VALIDATION");
  assert.equal(error.status, 400);
  assert.equal(error.message, "Title is required.");
});

test("auth errors clear both tokens and query caches", async () => {
  const cleared: string[] = [];

  await handleAuthError({
    clearSession: async () => {
      cleared.push("session");
    },
    clearQueryCaches: async () => {
      cleared.push("query-cache");
    },
  });

  assert.deepEqual(cleared.sort(), ["query-cache", "session"]);
});

test("a terminal auth error also clears the capture outbox", async () => {
  const cleared: string[] = [];

  await handleAuthError({
    clearSession: async () => {
      cleared.push("session");
    },
    clearQueryCaches: async () => {
      cleared.push("query-cache");
    },
    clearOutbox: async () => {
      cleared.push("outbox");
    },
  });

  assert.deepEqual(cleared.sort(), ["outbox", "query-cache", "session"]);
});

test("a terminal auth error also wipes the home-screen widget snapshot", async () => {
  const cleared: string[] = [];

  await handleAuthError({
    clearSession: async () => {
      cleared.push("session");
    },
    clearQueryCaches: async () => {
      cleared.push("query-cache");
    },
    clearWidgetSnapshot: async () => {
      cleared.push("widget");
    },
  });

  assert.deepEqual(cleared.sort(), ["query-cache", "session", "widget"]);
});

test("a failing token cleanup does not skip the query cache cleanup", async () => {
  let queryCleared = 0;

  await handleAuthError({
    clearSession: async () => {
      throw new Error("secure store unavailable");
    },
    clearQueryCaches: async () => {
      queryCleared += 1;
    },
  });

  assert.equal(queryCleared, 1);
});

test("transport failures keep their NETWORK/TIMEOUT classification", () => {
  for (const code of ["NETWORK", "TIMEOUT"] as const) {
    const error = captureApiError(() =>
      unwrapApiResult({ ok: false, error: { code, message: "offline", status: 0 } }),
    );
    assert.equal(error.code, code);
    assert.equal(error.status, 0);
  }
});
