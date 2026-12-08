import assert from "node:assert/strict";
import test from "node:test";

import type { InboxApi } from "@ega/api-client";
import type { InboxItem } from "@ega/contracts/inbox";

import {
  INBOX_CONVERT_INVALIDATION_KEYS,
  INBOX_MUTATION_RETRY,
  inboxMutationOptions,
  submitInboxCreate,
} from "../src/features/inbox/mutations";
import {
  INBOX_QUERY_KEY,
  INBOX_STALE_TIME,
  inboxQueryKey,
} from "../src/features/inbox/queries";

const sampleItem: InboxItem = {
  id: "note-1",
  title: "Idea",
  body: null,
  status: "inbox",
  type: "idea",
  projectId: null,
  priority: null,
  tags: [],
  createdAt: "2026-12-08T00:00:00.000Z",
  updatedAt: "2026-12-08T00:00:00.000Z",
  projectName: null,
};

test("inbox query keys separate the view and normalized search", () => {
  assert.deepEqual(INBOX_QUERY_KEY, ["inbox"]);
  assert.deepEqual(inboxQueryKey("active"), ["inbox", "active", ""]);
  assert.deepEqual(inboxQueryKey("archived", "  taxes "), ["inbox", "archived", "taxes"]);
  assert.notDeepEqual(inboxQueryKey("active", "a"), inboxQueryKey("active", "b"));
  assert.equal(INBOX_STALE_TIME, 30_000);
});

test("inbox mutations never retry", () => {
  assert.equal(INBOX_MUTATION_RETRY, 0);
  const options = inboxMutationOptions(async () => "ok");
  assert.equal(options.retry, 0);
  assert.equal(typeof options.onSettled, "function");
});

test("convert invalidates both inbox and tasks", () => {
  assert.deepEqual(INBOX_CONVERT_INVALIDATION_KEYS, [["inbox"], ["tasks"]]);
});

test("create forwards the idempotency key to the API", async () => {
  const seen: Array<{ title: string; key?: string }> = [];
  const api: Pick<InboxApi, "create"> = {
    async create(input, key) {
      seen.push({ title: input.title, key });
      return { ok: true, data: { ok: true, item: sampleItem } };
    },
  };

  await submitInboxCreate(api, { title: "Idea" }, "idem-123");

  assert.deepEqual(seen, [{ title: "Idea", key: "idem-123" }]);
});

test("create generates a key when the caller does not supply one", async () => {
  let seen: string | undefined;
  const api: Pick<InboxApi, "create"> = {
    async create(_input, key) {
      seen = key;
      return { ok: true, data: { ok: true, item: sampleItem } };
    },
  };

  await submitInboxCreate(api, { title: "Idea" });

  assert.equal(typeof seen, "string");
  assert.ok(seen && seen.length > 0);
});
