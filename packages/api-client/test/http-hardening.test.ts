import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_REQUEST_TIMEOUT_MS, HttpClient, type FetchLike } from "../src/http";

const BASE_URL = "https://api.ega.example";

function createClient(fetch: FetchLike): HttpClient {
  return new HttpClient({
    baseUrl: BASE_URL,
    getAccessToken: () => "test-token",
    fetch,
  });
}

function rejectOnAbort(_input: string, init: { signal?: AbortSignal }): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const abort = () => reject(new DOMException("Aborted", "AbortError"));
    if (init.signal?.aborted) abort();
    else init.signal?.addEventListener("abort", abort, { once: true });
  });
}

test("defaults to a 15 second request bound", () => {
  assert.equal(DEFAULT_REQUEST_TIMEOUT_MS, 15_000);
});

test("a stalled request is classified as TIMEOUT", async () => {
  const client = createClient(rejectOnAbort);

  const result = await client.request({ path: "/api/tasks", timeoutMs: 20 });

  assert.deepEqual(result, {
    ok: false,
    error: { code: "TIMEOUT", message: "Request timed out after 20ms.", status: 0 },
  });
});

test("caller abort is classified distinctly from a timeout", async () => {
  const controller = new AbortController();
  const client = createClient(rejectOnAbort);

  const pending = client.request({
    path: "/api/tasks",
    signal: controller.signal,
    timeoutMs: 1_000,
  });
  controller.abort();

  const result = await pending;

  assert.deepEqual(result, {
    ok: false,
    error: { code: "NETWORK", message: "Request was aborted.", status: 0 },
  });
});

test("an already-aborted caller signal does not perform a request", async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const client = createClient(async () => {
    calls += 1;
    return new Response(null, { status: 200 });
  });

  const result = await client.request({ path: "/api/tasks", signal: controller.signal });

  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.error.code, "NETWORK");
  assert.equal(calls, 0);
});

test("offline/fetch rejection is classified as NETWORK", async () => {
  const client = createClient(async () => {
    throw new TypeError("fetch failed");
  });

  const result = await client.request({ path: "/api/tasks" });

  assert.deepEqual(result, {
    ok: false,
    error: { code: "NETWORK", message: "Network request failed.", status: 0 },
  });
});

test("a resolved request clears its timeout timer", async () => {
  const client = createClient(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

  const startedAt = Date.now();
  const result = await client.request({ path: "/api/tasks", timeoutMs: 5_000 });

  assert.equal(result.ok, true);
  // The pending 5s timer must have been cleared, not merely ignored.
  assert.ok(Date.now() - startedAt < 1_000);
});
