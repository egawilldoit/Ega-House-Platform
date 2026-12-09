import type { CreateInboxInput } from "@ega/contracts/inbox";
import type { CreateTaskInput } from "@ega/contracts/mobile";

/**
 * Durable offline capture outbox.
 *
 * Writes are appended in order and replayed first-in-first-out by a
 * single-flight flush. Notes carry an idempotency key so a replay is safe even
 * after a timeout; task creates have no such key, so a timeout is marked
 * uncertain and waits for an explicit human Retry/Discard.
 */
export const OUTBOX_STORAGE_KEY = "ega.mobile.outbox.v1";

export type OutboxStatus = "pending" | "failed";

type OutboxEntryBase = {
  id: string;
  status: OutboxStatus;
  /** A task write whose response was lost; retrying it may duplicate the task. */
  uncertain?: boolean;
  errorMessage?: string;
  attempts: number;
  createdAt: string;
};

export type OutboxTaskEntry = OutboxEntryBase & {
  kind: "create-task";
  input: CreateTaskInput;
};

export type OutboxNoteEntry = OutboxEntryBase & {
  kind: "create-note";
  input: CreateInboxInput;
  idempotencyKey: string;
};

export type OutboxEntry = OutboxTaskEntry | OutboxNoteEntry;
export type OutboxKind = OutboxEntry["kind"];

export type OutboxStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

export type OutboxFlushSummary = {
  sent: number;
  failed: number;
  remaining: number;
};

export type OutboxDependencies = {
  getStorage: () => Promise<OutboxStorage>;
  now?: () => Date;
  generateId?: () => string;
  createTask?: (input: CreateTaskInput) => Promise<unknown>;
  createNote?: (input: CreateInboxInput, idempotencyKey: string) => Promise<unknown>;
};

export type EnqueueOptions = {
  idempotencyKey?: string;
  status?: OutboxStatus;
  uncertain?: boolean;
  errorMessage?: string;
};

export type EnqueueTask = (
  kind: "create-task",
  input: CreateTaskInput,
  options?: EnqueueOptions,
) => Promise<OutboxTaskEntry>;

export type EnqueueNote = (
  kind: "create-note",
  input: CreateInboxInput,
  options?: EnqueueOptions,
) => Promise<OutboxNoteEntry>;

export type OutboxController = {
  subscribe(listener: () => void): () => void;
  /** Stable snapshot for useSyncExternalStore; empty until hydrated. */
  list(): OutboxEntry[];
  hydrate(): Promise<OutboxEntry[]>;
  enqueue: EnqueueTask & EnqueueNote;
  retry(id: string): Promise<void>;
  discard(id: string): Promise<void>;
  clear(): Promise<void>;
  flush(): Promise<OutboxFlushSummary>;
};

export type OutboxFailure = "network" | "timeout" | "other";

/** Classify a transport error without depending on the API client at runtime. */
export function classifyOutboxFailure(error: unknown): OutboxFailure {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "NETWORK") return "network";
  if (code === "TIMEOUT") return "timeout";
  return "other";
}

export function outboxErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return "Could not sync.";
}

export function createOutboxIdempotencyKey(): string {
  return `outbox-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isOutboxEntry(value: unknown): value is OutboxEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  if (typeof entry.id !== "string") return false;
  if (entry.status !== "pending" && entry.status !== "failed") return false;
  if (!entry.input || typeof entry.input !== "object") return false;
  if (entry.kind === "create-task") return true;
  return entry.kind === "create-note" && typeof entry.idempotencyKey === "string";
}

/** Tolerate corrupt or older payloads: keep valid entries, drop the rest. */
export function parseOutboxEntries(raw: string | null): OutboxEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isOutboxEntry);
  } catch {
    return [];
  }
}

export function createOutboxController(dependencies: OutboxDependencies): OutboxController {
  const now = dependencies.now ?? (() => new Date());
  const generateId =
    dependencies.generateId ??
    (() => `${now().getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  const listeners = new Set<() => void>();

  let entries: OutboxEntry[] = [];
  let hydrated = false;
  let hydration: Promise<OutboxEntry[]> | null = null;
  let operationChain: Promise<unknown> = Promise.resolve();
  let flushInFlight: Promise<OutboxFlushSummary> | null = null;

  function notify(): void {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // One broken subscriber must not stop persistence or the others.
      }
    }
  }

  async function readStorage(): Promise<OutboxEntry[]> {
    const storage = await dependencies.getStorage();
    return parseOutboxEntries(await storage.getItem(OUTBOX_STORAGE_KEY));
  }

  function hydrate(): Promise<OutboxEntry[]> {
    if (hydrated) return Promise.resolve(entries);
    hydration ??= readStorage()
      .catch(() => [] as OutboxEntry[])
      .then((loaded) => {
        entries = loaded;
        hydrated = true;
        notify();
        return entries;
      })
      .finally(() => {
        hydration = null;
      });
    return hydration;
  }

  /** Serialize every read-modify-write so concurrent captures never clobber. */
  function mutate<T>(
    update: (current: OutboxEntry[]) => { next: OutboxEntry[]; result: T },
  ): Promise<T> {
    const run = operationChain.then(async () => {
      const current = await hydrate();
      const { next, result } = update(current);
      if (next !== current) {
        entries = next;
        notify();
        const storage = await dependencies.getStorage();
        await storage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(next));
      }
      return result;
    });
    operationChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  const enqueue = ((kind: OutboxKind, input: CreateTaskInput | CreateInboxInput, options: EnqueueOptions = {}) =>
    mutate((current) => {
      const base = {
        id: generateId(),
        status: options.status ?? "pending",
        uncertain: options.uncertain,
        errorMessage: options.errorMessage,
        attempts: 0,
        createdAt: now().toISOString(),
      } satisfies OutboxEntryBase;
      const entry: OutboxEntry =
        kind === "create-task"
          ? { ...base, kind, input: input as CreateTaskInput }
          : {
              ...base,
              kind,
              input: input as CreateInboxInput,
              idempotencyKey: options.idempotencyKey ?? createOutboxIdempotencyKey(),
            };
      return { next: [...current, entry], result: entry };
    })) as OutboxController["enqueue"];

  function retry(id: string): Promise<void> {
    return mutate((current) => {
      if (!current.some((entry) => entry.id === id)) return { next: current, result: undefined };
      const next = current.map((entry) =>
        entry.id === id
          ? ({ ...entry, status: "pending", uncertain: false, errorMessage: undefined } as OutboxEntry)
          : entry,
      );
      return { next, result: undefined };
    });
  }

  function discard(id: string): Promise<void> {
    return mutate((current) => {
      const next = current.filter((entry) => entry.id !== id);
      return { next: next.length === current.length ? current : next, result: undefined };
    });
  }

  function clear(): Promise<void> {
    return mutate((current) => ({
      next: current.length === 0 ? current : [],
      result: undefined,
    }));
  }

  async function runFlush(): Promise<OutboxFlushSummary> {
    const snapshot = await hydrate();
    let sent = 0;
    let failed = 0;

    for (const entry of snapshot) {
      if (entry.status !== "pending") continue;

      try {
        if (entry.kind === "create-task") {
          if (!dependencies.createTask) throw new Error("No task sender is configured.");
          await dependencies.createTask(entry.input);
        } else {
          if (!dependencies.createNote) throw new Error("No note sender is configured.");
          await dependencies.createNote(entry.input, entry.idempotencyKey);
        }

        await mutate((current) => ({
          next: current.filter((queued) => queued.id !== entry.id),
          result: undefined,
        }));
        sent += 1;
      } catch (error) {
        const failure = classifyOutboxFailure(error);
        const errorMessage = outboxErrorMessage(error);

        if (failure === "network") {
          // Still offline: keep FIFO order and stop until the next trigger.
          break;
        }

        if (failure === "timeout" && entry.kind === "create-note") {
          // The note key makes a replay safe; keep it pending for the next pass.
          await mutate((current) => ({
            next: current.map((queued) =>
              queued.id === entry.id ? { ...queued, attempts: queued.attempts + 1 } : queued,
            ),
            result: undefined,
          }));
          break;
        }

        await mutate((current) => ({
          next: current.map((queued) => {
            if (queued.id !== entry.id) return queued;
            if (failure === "timeout") {
              return {
                ...queued,
                status: "failed",
                uncertain: true,
                errorMessage,
                attempts: queued.attempts + 1,
              } as OutboxEntry;
            }
            return {
              ...queued,
              status: "failed",
              errorMessage,
              attempts: queued.attempts + 1,
            } as OutboxEntry;
          }),
          result: undefined,
        }));
        failed += 1;
      }
    }

    return { sent, failed, remaining: entries.length };
  }

  function flush(): Promise<OutboxFlushSummary> {
    if (flushInFlight) return flushInFlight;
    flushInFlight = runFlush().finally(() => {
      flushInFlight = null;
    });
    return flushInFlight;
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    list: () => entries,
    hydrate,
    enqueue,
    retry,
    discard,
    clear,
    flush,
  };
}

async function defaultStorage(): Promise<OutboxStorage> {
  // Lazy so pure unit tests never load the native AsyncStorage module.
  const { default: AsyncStorage } = await import("@react-native-async-storage/async-storage");
  return AsyncStorage;
}

async function defaultCreateTask(input: CreateTaskInput): Promise<unknown> {
  const { getApiClient, unwrapApiResult } = await import("./api");
  return unwrapApiResult(await getApiClient().tasks.create(input));
}

async function defaultCreateNote(
  input: CreateInboxInput,
  idempotencyKey: string,
): Promise<unknown> {
  const { getApiClient, unwrapApiResult } = await import("./api");
  // The transport accepts tag arrays only; contracts also allow one string.
  const tags = Array.isArray(input.tags) ? input.tags : input.tags ? [input.tags] : null;
  return unwrapApiResult(
    await getApiClient().inbox.create(
      {
        title: input.title,
        body: input.body ?? null,
        type: input.type ?? null,
        projectId: input.projectId ?? null,
        priority: input.priority ?? null,
        tags,
        tagsInput: input.tagsInput ?? null,
      },
      idempotencyKey,
    ),
  );
}

/** App-wide outbox bound to AsyncStorage and the authenticated API client. */
export const outbox = createOutboxController({
  getStorage: defaultStorage,
  createTask: defaultCreateTask,
  createNote: defaultCreateNote,
});

export const {
  subscribe: subscribeOutbox,
  list: listOutboxEntries,
  hydrate: hydrateOutbox,
  enqueue: enqueueOutboxEntry,
  retry: retryOutboxEntry,
  discard: discardOutboxEntry,
  clear: clearOutbox,
  flush: flushOutbox,
} = outbox;
