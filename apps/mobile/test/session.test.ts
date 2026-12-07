import assert from "node:assert/strict";
import test from "node:test";

import {
  createRefreshRequest,
  createSingleFlightRefresh,
  REFRESH_TIMEOUT_MS,
  type RefreshOutcome,
  type TokenPair,
  type TokenStorage,
} from "../src/lib/session";

function memoryStorage(initial: { accessToken?: string; refreshToken?: string } = {}) {
  let accessToken = initial.accessToken ?? null;
  let refreshToken = initial.refreshToken ?? null;
  const writes: TokenPair[] = [];

  const storage: TokenStorage = {
    async getAccessToken() {
      return accessToken;
    },
    async getRefreshToken() {
      return refreshToken;
    },
    async setTokens(tokens) {
      writes.push(tokens);
      accessToken = tokens.accessToken;
      if (tokens.refreshToken) refreshToken = tokens.refreshToken;
    },
    async clear() {
      accessToken = null;
      refreshToken = null;
    },
  };

  return { storage, writes, snapshot: () => ({ accessToken, refreshToken }) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

test("concurrent 401 refreshes share one in-flight request", async () => {
  let calls = 0;
  const gate = deferred<RefreshOutcome>();
  const memory = memoryStorage({ refreshToken: "refresh-1" });

  const refresh = createSingleFlightRefresh(async () => ({
    storage: memory.storage,
    requestRefresh: async () => {
      calls += 1;
      return gate.promise;
    },
  }));

  const first = refresh();
  const second = refresh();
  assert.equal(first, second, "second caller must reuse the in-flight promise");

  gate.resolve({
    status: "refreshed",
    tokens: { accessToken: "access-2", refreshToken: "refresh-2" },
  });

  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(calls, 1);
  assert.deepEqual(memory.snapshot(), {
    accessToken: "access-2",
    refreshToken: "refresh-2",
  });
});

test("a later refresh starts a new attempt after the first settles", async () => {
  let calls = 0;
  const memory = memoryStorage({ refreshToken: "refresh-1" });
  const refresh = createSingleFlightRefresh(async () => ({
    storage: memory.storage,
    requestRefresh: async () => {
      calls += 1;
      return { status: "refreshed", tokens: { accessToken: `access-${calls}` } };
    },
  }));

  assert.equal(await refresh(), true);
  assert.equal(await refresh(), true);
  assert.equal(calls, 2);
});

test("an expired refresh clears both tokens", async () => {
  const memory = memoryStorage({ accessToken: "access-1", refreshToken: "refresh-1" });
  const refresh = createSingleFlightRefresh(async () => ({
    storage: memory.storage,
    requestRefresh: async () => ({ status: "expired" }),
  }));

  assert.equal(await refresh(), false);
  assert.deepEqual(memory.snapshot(), { accessToken: null, refreshToken: null });
});

test("an unavailable refresh keeps the session for a later retry", async () => {
  const memory = memoryStorage({ accessToken: "access-1", refreshToken: "refresh-1" });
  const refresh = createSingleFlightRefresh(async () => ({
    storage: memory.storage,
    requestRefresh: async () => ({ status: "unavailable" }),
  }));

  assert.equal(await refresh(), false);
  assert.deepEqual(memory.snapshot(), {
    accessToken: "access-1",
    refreshToken: "refresh-1",
  });
});

test("a missing refresh token does not call the server", async () => {
  let calls = 0;
  const memory = memoryStorage();
  const refresh = createSingleFlightRefresh(async () => ({
    storage: memory.storage,
    requestRefresh: async () => {
      calls += 1;
      return { status: "expired" };
    },
  }));

  assert.equal(await refresh(), false);
  assert.equal(calls, 0);
});

test("refresh keeps the HTTP transport's 15 second bound", () => {
  assert.equal(REFRESH_TIMEOUT_MS, 15_000);
});

test("a stalled refresh times out as unavailable instead of hanging", async () => {
  const refresh = createRefreshRequest({
    timeoutMs: 20,
    fetch: (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      }),
  });

  assert.deepEqual(await refresh("refresh-1"), { status: "unavailable" });
});

test("a rejected refresh resolves false and releases the lock", async () => {
  let calls = 0;
  const memory = memoryStorage({ refreshToken: "refresh-1" });
  const refresh = createSingleFlightRefresh(async () => ({
    storage: memory.storage,
    requestRefresh: async () => {
      calls += 1;
      throw new Error("boom");
    },
  }));

  assert.equal(await refresh(), false);
  assert.equal(await refresh(), false);
  assert.equal(calls, 2);
});
