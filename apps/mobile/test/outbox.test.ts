import assert from "node:assert/strict";
import test from "node:test";

import type { CreateInboxInput } from "@ega/contracts/inbox";
import type { CreateTaskInput } from "@ega/contracts/mobile";

import {
  classifyOutboxFailure,
  createOutboxController,
  OUTBOX_STORAGE_KEY,
  parseOutboxEntries,
  type OutboxStorage,
} from "../src/lib/outbox";

function memoryStorage(): OutboxStorage & { raw: () => string | null } {
  const data = new Map<string, string>();
  return {
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
    raw: () => data.get(OUTBOX_STORAGE_KEY) ?? null,
  };
}

function counters(): () => string {
  let next = 0;
  return () => `id-${++next}`;
}

function taskInput(title: string): CreateTaskInput {
  return {
    title,
    projectId: "project-1",
    goalId: null,
    description: null,
    blockedReason: null,
    status: "todo",
    priority: "medium",
    dueDate: null,
    estimateMinutes: null,
  };
}

function noteInput(title: string): CreateInboxInput {
  return { title };
}

function codedError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

test("entries persist in FIFO order and hydrate in another controller", async () => {
  const storage = memoryStorage();
  const generateId = counters();
  const first = createOutboxController({
    getStorage: async () => storage,
    generateId,
    now: () => new Date("2026-12-08T10:00:00.000Z"),
  });

  await first.enqueue("create-task", taskInput("A"));
  await first.enqueue("create-note", noteInput("B"), { idempotencyKey: "key-b" });

  const second = createOutboxController({ getStorage: async () => storage });
  const loaded = await second.hydrate();

  assert.deepEqual(
    loaded.map((entry) => [entry.kind, entry.input.title]),
    [
      ["create-task", "A"],
      ["create-note", "B"],
    ],
  );
  assert.equal(loaded[1]?.kind === "create-note" ? loaded[1].idempotencyKey : null, "key-b");
});

test("flush sends in FIFO order and removes successes", async () => {
  const calls: string[] = [];
  const controller = createOutboxController({
    getStorage: async () => memoryStorage(),
    generateId: counters(),
    createTask: async (input) => {
      calls.push(`task:${input.title}`);
    },
    createNote: async (input, key) => {
      calls.push(`note:${input.title}:${key}`);
    },
  });

  await controller.enqueue("create-task", taskInput("A"));
  await controller.enqueue("create-note", noteInput("B"), { idempotencyKey: "key-b" });

  const summary = await controller.flush();

  assert.deepEqual(calls, ["task:A", "note:B:key-b"]);
  assert.deepEqual(summary, { sent: 2, failed: 0, remaining: 0 });
  assert.equal(controller.list().length, 0);
});

test("a note timeout stays pending because its key makes replay safe", async () => {
  let attempts = 0;
  const controller = createOutboxController({
    getStorage: async () => memoryStorage(),
    generateId: counters(),
    createNote: async () => {
      attempts += 1;
      if (attempts === 1) throw codedError("TIMEOUT");
    },
  });

  await controller.enqueue("create-note", noteInput("slow"), { idempotencyKey: "key-1" });
  await controller.flush();

  assert.equal(controller.list()[0]?.status, "pending");
  assert.equal(controller.list()[0]?.attempts, 1);

  await controller.flush();
  assert.equal(attempts, 2);
  assert.equal(controller.list().length, 0);
});

test("a task timeout becomes failed and uncertain and is never auto-retried", async () => {
  let attempts = 0;
  const controller = createOutboxController({
    getStorage: async () => memoryStorage(),
    generateId: counters(),
    createTask: async () => {
      attempts += 1;
      throw codedError("TIMEOUT");
    },
  });

  await controller.enqueue("create-task", taskInput("maybe saved"));
  await controller.flush();

  const entry = controller.list()[0];
  assert.equal(entry?.status, "failed");
  assert.equal(entry?.uncertain, true);

  await controller.flush();
  assert.equal(attempts, 1);
});

test("a network failure stops the pass and keeps FIFO entries pending", async () => {
  const calls: string[] = [];
  const controller = createOutboxController({
    getStorage: async () => memoryStorage(),
    generateId: counters(),
    createTask: async (input) => {
      calls.push(input.title);
      throw codedError("NETWORK");
    },
  });

  await controller.enqueue("create-task", taskInput("A"));
  await controller.enqueue("create-task", taskInput("B"));
  await controller.flush();

  assert.deepEqual(calls, ["A"]);
  assert.equal(controller.list().length, 2);
  assert.ok(controller.list().every((entry) => entry.status === "pending"));
});

test("explicit retry resets an uncertain task and discard removes it", async () => {
  const controller = createOutboxController({
    getStorage: async () => memoryStorage(),
    generateId: counters(),
    createTask: async () => {
      throw codedError("TIMEOUT");
    },
  });

  await controller.enqueue("create-task", taskInput("uncertain"));
  await controller.flush();
  const id = controller.list()[0]!.id;

  await controller.retry(id);
  assert.equal(controller.list()[0]?.status, "pending");
  assert.equal(controller.list()[0]?.uncertain, false);

  await controller.discard(id);
  assert.equal(controller.list().length, 0);
});

test("concurrent captures serialize instead of losing entries", async () => {
  const controller = createOutboxController({
    getStorage: async () => memoryStorage(),
    generateId: counters(),
  });

  await Promise.all([
    controller.enqueue("create-task", taskInput("A")),
    controller.enqueue("create-task", taskInput("B")),
    controller.enqueue("create-note", noteInput("C")),
  ]);

  assert.deepEqual(
    controller.list().map((entry) => entry.input.title),
    ["A", "B", "C"],
  );
});

test("concurrent flushes share one single-flight pass", async () => {
  let attempts = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const controller = createOutboxController({
    getStorage: async () => memoryStorage(),
    generateId: counters(),
    createTask: async () => {
      attempts += 1;
      await gate;
    },
  });

  await controller.enqueue("create-task", taskInput("A"));
  const first = controller.flush();
  const second = controller.flush();
  assert.equal(first, second);

  release();
  await first;
  assert.equal(attempts, 1);
});

test("clear empties memory and storage", async () => {
  const storage = memoryStorage();
  const controller = createOutboxController({
    getStorage: async () => storage,
    generateId: counters(),
  });

  await controller.enqueue("create-note", noteInput("A"), { idempotencyKey: "k" });
  await controller.clear();

  assert.equal(controller.list().length, 0);
  assert.equal((await createOutboxController({ getStorage: async () => storage }).hydrate()).length, 0);
});

test("failure classification and corrupt payload handling", () => {
  assert.equal(classifyOutboxFailure(codedError("NETWORK")), "network");
  assert.equal(classifyOutboxFailure(codedError("TIMEOUT")), "timeout");
  assert.equal(classifyOutboxFailure(new Error("nope")), "other");
  assert.deepEqual(parseOutboxEntries("not json"), []);
  assert.deepEqual(parseOutboxEntries(JSON.stringify([{ id: "missing-fields" }])), []);
});
