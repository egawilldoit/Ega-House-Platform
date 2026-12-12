import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";

import { createMcpAuthInfo } from "@/lib/mcp/auth-info";
import type { McpAuditEventInput } from "@/lib/mcp/audit-repository";
import type { McpDatabase } from "@/lib/mcp/mcp-database.types";
import { getPermissionsForProfile } from "@/lib/mcp/permissions";
import type { McpPrincipal } from "@/lib/mcp/principal";

/**
 * Leaf module for the real-client MCP E2E: in-memory persistence fakes and the
 * module-boundary mocks for `@ega/application` / `@ega/data-access`.
 *
 * IMPORTANT: this module must NOT import anything from the production MCP
 * graph (route-runtime, write-tool-handlers, web-transport-handler, …). The
 * vi.mock factories in mcp-real-v2-client.e2e.test.ts import THIS module; a
 * production-graph import here would re-enter the mocked module graph and
 * deadlock ESM evaluation.
 *
 * What is faked here (test boundary, documented):
 * - bearer token → McpPrincipal map instead of Supabase token verification
 *   (identity still derives only from the verified bearer token);
 * - an in-memory table store behind a minimal Supabase query-builder fake
 *   (select/eq/is/order/limit/insert/update/single/maybeSingle/rpc) sized to
 *   the exact query shapes the production handlers and repositories issue;
 *   RLS and the full fenced-ledger state machine (lease expiry, stale-token
 *   fencing, FAILED_FINAL) are not modeled here; they are proved against real
 *   Postgres by `scripts/db/mcp-receipt-invariant-verify.mjs`.
 * - `@ega/application` services and `@ega/data-access` repositories as
 *   store-backed fakes, vi.fn-wrapped so tests can assert canonical calls.
 */

export const OWNER_USER_IDS = {
  readOnly: "11111111-1111-4111-8111-111111111111",
  workspaceManager: "22222222-2222-4222-8222-222222222222",
  taskManager: "44444444-4444-4444-8444-444444444444",
};

export function principalForProfile(
  profile: McpPrincipal["permissionProfile"],
  ownerUserId: string,
): McpPrincipal {
  return {
    ownerUserId,
    oauthClientId: "e2e-mcp-client",
    grantId: "33333333-3333-4333-8333-333333333333",
    permissionProfile: profile,
    permissionsVersion: 1,
    permissions: getPermissionsForProfile(profile),
  };
}

export const E2E_PRINCIPALS: Record<string, McpPrincipal | undefined> = {
  "ro-token": principalForProfile("read_only", OWNER_USER_IDS.readOnly),
  // task_manager holds tasks.create/update but NOT projects.create — the only
  // profile whose write registry is reachable (any write permission registers
  // the write tools) while a specific write handler still denies. This is how
  // the handler-level PERMISSION_DENIED path is exercised through the wire.
  "tm-token": principalForProfile("task_manager", OWNER_USER_IDS.taskManager),
  "wm-token": principalForProfile("workspace_manager", OWNER_USER_IDS.workspaceManager),
  // Simulates a token whose grant lookup fails / is revoked. The production
  // verifier (verifyMcpHandlerToken) returns an AuthInfo with empty scopes
  // for this case (valid token, missing grant) which the auth wrapper
  // translates to 403 insufficient_scope — not 401 invalid_token.
  "revoked-token": undefined,
};

export function authInfoForToken(bearerToken: string): ReturnType<typeof createMcpAuthInfo> | undefined {
  const principal = E2E_PRINCIPALS[bearerToken];
  if (principal) return createMcpAuthInfo(bearerToken, principal);
  if (bearerToken === "revoked-token") {
    return {
      token: bearerToken,
      clientId: "e2e-mcp-client",
      scopes: [],
      extra: { ownerUserId: OWNER_USER_IDS.readOnly },
    } as unknown as ReturnType<typeof createMcpAuthInfo>;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// In-memory persistence fake
// ---------------------------------------------------------------------------

export type StoreRow = Record<string, unknown>;

export type RecordedMutation = {
  table: string;
  op: "insert" | "update";
  patch?: StoreRow;
  rowIds: unknown[];
};

export type RecordedRpcCall = {
  fn: string;
  args: Record<string, unknown>;
};

export type McpE2eStore = {
  tables: Map<string, StoreRow[]>;
  mutations: RecordedMutation[];
  rpcCalls: RecordedRpcCall[];
  auditEvents: McpAuditEventInput[];
  ledger: Map<string, { argsHash: string; claimToken: string; resultPayload?: StoreRow }>;
  seed: (table: string, row: StoreRow) => StoreRow;
};

function nowIso(): string {
  return new Date("2026-08-28T10:00:00.000Z").toISOString();
}

const TABLE_DEFAULTS: Record<string, () => StoreRow> = {
  week_reviews: () => ({ id: randomUUID(), created_at: nowIso(), updated_at: nowIso() }),
  projects: () => ({ id: randomUUID(), status: "active", created_at: nowIso(), updated_at: nowIso() }),
  goals: () => ({ id: randomUUID(), status: "draft", created_at: nowIso(), updated_at: nowIso() }),
  tasks: () => ({
    id: randomUUID(),
    status: "todo",
    priority: "medium",
    description: null,
    blocked_reason: null,
    estimate_minutes: null,
    focus_rank: null,
    due_date: null,
    planned_for_date: null,
    start_date: null,
    scheduled_start_at: null,
    scheduled_end_at: null,
    completed_at: null,
    archived_at: null,
    goal_id: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  }),
  task_sessions: () => ({
    id: randomUUID(),
    ended_at: null,
    duration_seconds: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  }),
  idea_notes: () => ({
    id: randomUUID(),
    status: "inbox",
    type: "idea",
    body: null,
    project_id: null,
    priority: null,
    tags: [],
    created_at: nowIso(),
    updated_at: nowIso(),
  }),
};

/** Postgres ILIKE semantics: `%` any run, `_` one char, `*` PostgREST alias for `%`, `\x` literal x. */
export function ilikePatternToRegExp(pattern: string): RegExp {
  let source = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "\\" && i + 1 < pattern.length) {
      source += pattern[i + 1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      i += 1;
    } else if (ch === "%" || ch === "*") {
      // PostgREST translates `*` to `%` for like/ilike patterns.
      source += ".*";
    } else if (ch === "_") {
      source += ".";
    } else {
      source += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  source += "$";
  return new RegExp(source, "is");
}

export function createMcpE2eStore(): McpE2eStore {
  const tables = new Map<string, StoreRow[]>();
  const mutations: RecordedMutation[] = [];
  const rpcCalls: RecordedRpcCall[] = [];
  const auditEvents: McpAuditEventInput[] = [];
  const ledger = new Map<string, { argsHash: string; claimToken: string; resultPayload?: StoreRow }>();

  return {
    tables,
    mutations,
    rpcCalls,
    auditEvents,
    ledger,
    seed(table, row) {
      const rows = tables.get(table) ?? [];
      const full = { ...(TABLE_DEFAULTS[table]?.() ?? {}), ...row };
      rows.push(full);
      tables.set(table, rows);
      return full;
    },
  };
}

type QueryState = {
  op: "select" | "insert" | "update";
  conflict?: string[];
  predicates: Array<(row: StoreRow) => boolean>;
  offset: number;
  values: StoreRow | StoreRow[] | null;
  patch: StoreRow | null;
  eqFilters: Array<{ col: string; val: unknown }>;
  isFilters: Array<{ col: string; val: unknown }>;
  orders: Array<{ col: string; ascending: boolean }>;
  limit: number | null;
  select: string;
  single: boolean;
  maybeSingle: boolean;
};

function relationValue(
  store: McpE2eStore,
  row: StoreRow,
  relation: "projects" | "goals",
): unknown {
  const foreignKey = relation === "projects" ? "project_id" : "goal_id";
  const foreignId = row[foreignKey];
  if (typeof foreignId !== "string") return null;
  const table = store.tables.get(relation) ?? [];
  const foreignRow = table.find((candidate) => candidate.id === foreignId);
  if (!foreignRow) return null;
  return relation === "projects"
    ? { id: foreignRow.id, slug: foreignRow.slug ?? null, name: foreignRow.name ?? null }
    : { id: foreignRow.id, title: foreignRow.title ?? null };
}

function projectRow(store: McpE2eStore, row: StoreRow, select: string): StoreRow {
  const projected: StoreRow = { ...row };
  if (select.includes("projects")) projected.projects = relationValue(store, row, "projects");
  if (select.includes("goals") && select.includes("(")) projected.goals = relationValue(store, row, "goals");
  if (select.includes("tasks(")) {
    const task = (store.tables.get("tasks") ?? []).find((task) => task.id === row.task_id);
    projected.tasks = task ? projectRow(store, task, select.replace("tasks(", "")) : null;
  }
  if (select.includes("area:areas")) projected.area = (store.tables.get("areas") ?? []).find((area) => area.id === row.area_id) ?? null;
  if (select.includes("block:daily_work_blocks")) {
    const block = (store.tables.get("daily_work_blocks") ?? []).find((block) => block.id === row.work_block_id);
    projected.block = block ? projectRow(store, block, "area:areas") : null;
  }
  return projected;
}

function matchesFilters(state: QueryState, row: StoreRow): boolean {
  for (const filter of state.eqFilters) {
    if (row[filter.col] !== filter.val) return false;
  }
  for (const filter of state.isFilters) {
    if (filter.val === null ? row[filter.col] != null : row[filter.col] !== filter.val) return false;
  }
  return state.predicates.every((predicate) => predicate(row));
}

export function createFakeSupabaseClient(
  store: McpE2eStore,
  accessToken: string,
): SupabaseClient<McpDatabase> {
  void accessToken;

  const from = (table: string) => {
    const state: QueryState = {
      op: "select",
      predicates: [],
      offset: 0,
      values: null,
      patch: null,
      eqFilters: [],
      isFilters: [],
      orders: [],
      limit: null,
      select: "*",
      single: false,
      maybeSingle: false,
    };

    const execute = async (): Promise<{ data: unknown; count?: number; error: { message: string } | null }> => {
      const rows = store.tables.get(table) ?? [];
      if (state.op === "insert") {
        const inserts = Array.isArray(state.values) ? state.values : state.values ? [state.values] : [];
        const inserted: StoreRow[] = [];
        for (const values of inserts) {
          const row: StoreRow = { ...(TABLE_DEFAULTS[table]?.() ?? {}), ...values };
          const existing = state.conflict ? rows.find((candidate) => state.conflict!.every((key) => candidate[key] === values[key])) : undefined;
          if (existing) Object.assign(existing, values);
          else rows.push(row);
          inserted.push(existing ?? row);
        }
        store.tables.set(table, rows);
        store.mutations.push({ table, op: "insert", rowIds: inserted.map((row) => row.id) });
        return { data: state.single ? (inserted[0] ?? null) : inserted, error: null };
      }
      if (state.op === "update") {
        const matched = rows.filter((row) => matchesFilters(state, row));
        for (const row of matched) Object.assign(row, state.patch ?? {});
        store.mutations.push({
          table,
          op: "update",
          patch: { ...(state.patch ?? {}) },
          rowIds: matched.map((row) => row.id),
        });
        const data = matched.map((row) => projectRow(store, row, state.select));
        if (state.single) {
          return data.length === 1
            ? { data: data[0], error: null }
            : { data: null, error: { message: `Expected single row for ${table}, got ${data.length}` } };
        }
        if (state.maybeSingle) return { data: data[0] ?? null, error: null };
        return { data, error: null };
      }
      let out = rows
        .filter((row) => matchesFilters(state, row))
        .map((row) => projectRow(store, row, state.select));
      for (const order of [...state.orders].reverse()) {
        out = [...out].sort((a, b) => {
          const av = String(a[order.col]);
          const bv = String(b[order.col]);
          const cmp = av === bv ? 0 : av > bv ? 1 : -1;
          return order.ascending ? cmp : -cmp;
        });
      }
      const count = out.length;
      out = out.slice(state.offset);
      if (state.limit !== null) out = out.slice(0, state.limit);
      if (state.single) {
        return out.length === 1
          ? { data: out[0], error: null }
          : { data: null, error: { message: `Expected single row for ${table}, got ${out.length}` } };
      }
      if (state.maybeSingle) return { data: out[0] ?? null, error: null };
      return { data: out, count, error: null };
    };

    const builder = {
      select(columns: string) {
        state.select = columns;
        return builder;
      },
      eq(col: string, val: unknown) {
        state.eqFilters.push({ col, val });
        return builder;
      },
      gte(col: string, val: string) { state.predicates.push((row) => String(row[col]) >= val); return builder; },
      lte(col: string, val: string) { state.predicates.push((row) => String(row[col]) <= val); return builder; },
      lt(col: string, val: string) { state.predicates.push((row) => String(row[col]) < val); return builder; },
      neq(col: string, val: unknown) { state.predicates.push((row) => row[col] !== val); return builder; },
      in(col: string, vals: readonly unknown[]) { state.predicates.push((row) => vals.includes(row[col])); return builder; },
      or(expression: string) {
        const splitTerms = (value: string) => value.split(/,(?![^()]*\))/);
        const matches = (value: string, row: StoreRow): boolean => {
          if (value.startsWith("and(")) return splitTerms(value.slice(4, -1)).every((term) => matches(term, row));
          const firstDot = value.indexOf(".");
          const col = value.slice(0, firstDot);
          const rest = value.slice(firstDot + 1);
          if (rest.startsWith("not.in.(")) {
            const ids = rest.slice("not.in.(".length, -1).split(",").filter(Boolean);
            return row[col] != null && !ids.includes(String(row[col]));
          }
          if (rest.startsWith("not.is.")) return row[col] != null;
          const secondDot = rest.indexOf(".");
          const operator = rest.slice(0, secondDot);
          const expected = rest.slice(secondDot + 1);
          if (operator === "not") return row[col] != null;
          if (operator === "is") return row[col] == null;
          if (operator === "ilike") return row[col] != null && ilikePatternToRegExp(expected).test(String(row[col]));
          if (operator === "gte") return row[col] != null && String(row[col]) >= expected;
          if (operator === "gt") return row[col] != null && String(row[col]) > expected;
          if (operator === "lt") return row[col] != null && String(row[col]) < expected;
          return String(row[col]) === expected;
        };
        state.predicates.push((row) => splitTerms(expression).some((term) => matches(term, row)));
        return builder;
      },
      ilike(col: string, pattern: string) {
        const regex = ilikePatternToRegExp(pattern);
        state.predicates.push((row) => row[col] != null && regex.test(String(row[col])));
        return builder;
      },
      not(col: string, operator: string, val: unknown) {
        if (operator === "is" && val === null) {
          state.predicates.push((row) => row[col] != null);
        } else if (operator === "in" && typeof val === "string") {
          const ids = val.replace(/^\(|\)$/g, "").split(",").filter(Boolean);
          state.predicates.push((row) => row[col] == null || !ids.includes(String(row[col])));
        } else {
          state.predicates.push((row) => row[col] !== val);
        }
        return builder;
      },
      contains(col: string, vals: readonly unknown[]) {
        state.predicates.push((row) => Array.isArray(row[col]) && vals.every((v) => (row[col] as unknown[]).includes(v)));
        return builder;
      },
      range(start: number, end: number) { state.offset = start; state.limit = end - start + 1; return builder; },
      upsert(values: StoreRow, options: { onConflict: string }) { state.op = "insert"; state.values = values; state.conflict = options.onConflict.split(","); return builder; },
      is(col: string, val: unknown) {
        state.isFilters.push({ col, val });
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        state.orders.push({ col, ascending: opts?.ascending !== false });
        return builder;
      },
      limit(count: number) {
        state.limit = count;
        return builder;
      },
      insert(values: StoreRow | StoreRow[]) {
        state.op = "insert";
        state.values = values;
        return builder;
      },
      update(patch: StoreRow) {
        state.op = "update";
        state.patch = patch;
        return builder;
      },
      single() {
        state.single = true;
        return builder;
      },
      maybeSingle() {
        state.maybeSingle = true;
        return builder;
      },
      then: (
        onFulfilled?: (value: { data: unknown; error: { message: string } | null }) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) => execute().then(onFulfilled, onRejected),
    };
    return builder;
  };

  const rpc = (fn: string, args: Record<string, unknown>) => {
    store.rpcCalls.push({ fn, args });
    if (fn === "mcp_get_calendar_sync_status") {
      return Promise.resolve({ data: { connection: { connected: false, needsReconnect: false, accountEmail: null, calendarId: "primary", destinationKey: null }, run: null, pausedRun: null, tasks: [] }, error: null });
    }
    if (fn === "mcp_retry_calendar_sync") return Promise.resolve({ data: { ok: false, reason: "disconnected" }, error: null });
    if (fn === "mcp_claim_mutation_receipt") {
      const key = `${String(args.p_tool_name)}:${String(args.p_operation_id)}`;
      const existing = store.ledger.get(key);
      if (!existing) {
        const claimToken = randomUUID();
        store.ledger.set(key, { argsHash: String(args.p_args_hash), claimToken });
        return Promise.resolve({ data: { claim_outcome: "CLAIM_GRANTED", claim_token: claimToken, existing_result: null }, error: null });
      }
      if (existing.argsHash !== String(args.p_args_hash)) {
        return Promise.resolve({ data: { claim_outcome: "CONFLICT", claim_token: null, existing_result: null }, error: null });
      }
      if (existing.resultPayload) {
        return Promise.resolve({ data: { claim_outcome: "REPLAY", claim_token: null, existing_result: existing.resultPayload }, error: null });
      }
      return Promise.resolve({ data: { claim_outcome: "IN_PROGRESS", claim_token: null, existing_result: null }, error: null });
    }
    if (fn === "mcp_store_mutation_result") {
      const key = `${String(args.p_tool_name)}:${String(args.p_operation_id)}`;
      const existing = store.ledger.get(key);
      if (existing && existing.claimToken === args.p_claim_token) existing.resultPayload = args.p_result_payload as StoreRow;
      return Promise.resolve({ data: null, error: null });
    }
    if (fn === "mcp_fail_mutation_result") return Promise.resolve({ data: null, error: null });
    if (fn === "record_mcp_audit_event") {
      const authInfo = authInfoForToken(accessToken);
      const principal = authInfo?.extra?.principal as McpPrincipal | undefined;
      if (!principal) {
        return Promise.resolve({ data: null, error: { message: "MCP authorization grant not found" } });
      }
      store.auditEvents.push({
        principal,
        requestId: String(args.p_request_id),
        toolName: String(args.p_tool_name),
        outcome: args.p_outcome as McpAuditEventInput["outcome"],
        durationMs: Number(args.p_duration_ms),
        errorCode: args.p_error_code == null ? undefined : String(args.p_error_code),
        metadata: (args.p_metadata ?? {}) as McpAuditEventInput["metadata"],
      });
      const row = store.seed("agent_integration_events", {
        owner_user_id: principal.ownerUserId,
        oauth_client_id: principal.oauthClientId,
        grant_id: principal.grantId,
        request_id: String(args.p_request_id),
        tool_name: String(args.p_tool_name),
        outcome: args.p_outcome,
        duration_ms: Number(args.p_duration_ms),
        error_code: args.p_error_code ?? null,
        metadata: args.p_metadata ?? {},
      });
      return Promise.resolve({ data: row.id, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  };

  return {
    from,
    rpc,
  } as unknown as SupabaseClient<McpDatabase>;
}

// ---------------------------------------------------------------------------
// Current-store slot shared with the vi.mock module factories
// ---------------------------------------------------------------------------

let currentStore: McpE2eStore | undefined;

export function setCurrentE2eStore(store: McpE2eStore | undefined): void {
  currentStore = store;
}

export function requireCurrentE2eStore(): McpE2eStore {
  if (!currentStore) throw new Error("E2E store not initialized; call createMcpE2eRuntime first.");
  return currentStore;
}

// ---------------------------------------------------------------------------
// vi.mock module factories (imported by the test file — leaf only, no cycle)
// ---------------------------------------------------------------------------

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
}

function storeOk(values: StoreRow): { ok: true; values: StoreRow } {
  return { ok: true, values };
}

function storeData(data: unknown): { ok: true; data: unknown } {
  return { ok: true, data };
}

function ownedTask(ownerUserId: string, taskId: string): StoreRow | undefined {
  return (requireCurrentE2eStore().tables.get("tasks") ?? []).find(
    (row) => row.owner_user_id === ownerUserId && row.id === taskId,
  );
}

function taskRecord(row: StoreRow) {
  return {
    id: row.id as string,
    title: row.title as string,
    description: row.description as string | null,
    blockedReason: row.blocked_reason as string | null,
    status: row.status as string,
    priority: row.priority as string,
    dueDate: row.due_date as string | null,
    estimateMinutes: row.estimate_minutes as number | null,
    projectId: row.project_id as string,
    goalId: row.goal_id as string | null,
    plannedForDate: row.planned_for_date as string | null,
    focusRank: row.focus_rank as number | null,
    archivedAt: row.archived_at as string | null,
    updatedAt: row.updated_at as string,
    reminders: [],
    recurrence: null,
  };
}

function timerRecord(row: StoreRow) {
  const task = typeof row.task_id === "string" ? ownedTask(row.owner_user_id as string, row.task_id) : undefined;
  return {
    id: row.id as string,
    taskId: row.task_id as string,
    startedAt: row.started_at as string,
    endedAt: row.ended_at as string | null,
    durationSeconds: row.duration_seconds as number | null,
    taskTitle: (task?.title as string | undefined) ?? null,
    workBlockId: (row.work_block_id as string | null) ?? null,
    handoffNote: (row.handoff_note as string | null) ?? null,
    projectId: (task?.project_id as string | null) ?? null,
    projectName: task?.project_id ? (requireCurrentE2eStore().tables.get("projects") ?? []).find((project) => project.id === task.project_id)?.name ?? null : null,
  };
}

/**
 * Module mock for `@ega/application`.
 *
 * - `normalizeProjectSlug` must behave like the canonical slug normalizer; the
 *   production write handler dynamically imports it.
 * - Service fakes apply the equivalent effect to the in-memory store so
 *   behavior assertions stay meaningful if the lead-integrated write modules
 *   (apps/web/src/lib/mcp/write/*) route through `@ega/application`; they are
 *   vi.fn-wrapped so tests can assert canonical calls.
 */
export function buildApplicationModuleMock(): Record<string, unknown> {
  const store = () => requireCurrentE2eStore();

  const createProjectInApplication = vi.fn(
    (actor: { userId: string }, _repository: unknown, input: { name?: string; slug?: string; description?: string | null }) => {
      const row = store().seed("projects", {
        owner_user_id: actor.userId,
        name: input.name ?? "",
        slug: input.slug ?? "",
        description: input.description ?? null,
      });
      return Promise.resolve(storeOk({ name: row.name as string, slug: row.slug as string, description: row.description }));
    },
  );

  const createTaskInApplication = vi.fn(
    (actor: { userId: string }, _repository: unknown, input: StoreRow) => {
      const row = store().seed("tasks", {
        owner_user_id: actor.userId,
        project_id: input.projectId,
        goal_id: input.goalId ?? null,
        title: input.title ?? "",
        status: input.status ?? "todo",
        priority: input.priority ?? "medium",
      });
      return Promise.resolve(storeData(row));
    },
  );

  const getTaskReadModelInApplication = vi.fn(
    async (actor: { userId: string }, repository: { getTask: (actor: { userId: string }, taskId: string) => Promise<{ ok: boolean; value?: StoreRow | null }> }, taskIdInput: unknown) => {
      const result = await repository.getTask(actor, String(taskIdInput ?? "").trim());
      return result.ok
        ? { ok: true, data: result.value ?? null }
        : { ok: false, errorMessage: "Unable to load task right now." };
    },
  );

  const clearCompletedTodayInApplication = vi.fn(
    (actor: { userId: string }, _repository: unknown, input: { date: string }) => {
      const rows = store().tables.get("tasks") ?? [];
      let cleared = 0;
      for (const row of rows) {
        if (
          row.owner_user_id === actor.userId
          && row.planned_for_date === input.date
          && row.status === "completed"
        ) {
          row.planned_for_date = null;
          cleared += 1;
        }
      }
      store().mutations.push({ table: "tasks", op: "update", patch: { planned_for_date: null }, rowIds: [] });
      return Promise.resolve(storeData({ clearedCount: cleared }));
    },
  );

  const planTaskForTodayInApplication = vi.fn(
    (actor: { userId: string }, _repository: unknown, input: { taskId: string; date: string }) => {
      const rows = store().tables.get("tasks") ?? [];
      const row = rows.find(
        (candidate) => candidate.owner_user_id === actor.userId && candidate.id === input.taskId,
      );
      if (!row) return Promise.resolve({ ok: false, errorMessage: "Task not found." });
      row.planned_for_date = input.date;
      return Promise.resolve(storeData(row));
    },
  );

  const startTaskSessionInApplication = vi.fn(
    (actor: { userId: string }, _repository: unknown, input: { taskId: string }) => {
      const row = store().seed("task_sessions", {
        owner_user_id: actor.userId,
        task_id: input.taskId,
        started_at: nowIso(),
      });
      return Promise.resolve(storeData(row));
    },
  );

  const stopTaskSessionInApplication = vi.fn(
    (actor: { userId: string }, _repository: unknown, input: { sessionId: string }) => {
      const rows = store().tables.get("task_sessions") ?? [];
      const row = rows.find(
        (candidate) => candidate.owner_user_id === actor.userId && candidate.id === input.sessionId,
      );
      if (!row) return Promise.resolve({ ok: false, errorMessage: "No open timer session." });
      if (row.ended_at) {
        return Promise.resolve(
          storeData({ status: "already_stopped", sessionId: row.id, taskId: row.task_id }),
        );
      }
      row.ended_at = nowIso();
      row.duration_seconds = 0;
      return Promise.resolve(
        storeData({ status: "stopped", sessionId: row.id, taskId: row.task_id }),
      );
    },
  );

  const getTodayPlanInApplication = vi.fn(
    async (
      actor: { userId: string },
      port: { listSelectedTasks: (actor: { userId: string }, date: string) => Promise<{ ok: boolean; value?: StoreRow[] }> },
      input: { date?: string },
    ) => {
      const date = input.date ?? nowIso().slice(0, 10);
      const selected = await port.listSelectedTasks(actor, date);
      return storeData({
        date,
        sections: [{ id: "selected", tasks: selected.value ?? [] }],
        suggestions: [],
        summary: {},
        activeTimer: null,
      });
    },
  );

  const notReachedService = (name: string) =>
    vi.fn(() => {
      throw new Error(`@ega/application mock: ${name} is not expected to be called by E2E scenarios`);
    });

  return {
    normalizeProjectSlug: (value: string) => slugify(value),
    createAuthenticatedActorFromIdentity: (identity: { id: string }) => ({ userId: identity.id }),
    createAuthenticatedActor: (identity: { userId?: string; id?: string }) => ({
      userId: identity.userId ?? identity.id,
    }),
    TIMER_ALREADY_RUNNING_MESSAGE: "A timer is already running.",
    TIMER_NO_OPEN_SESSION_MATCH_MESSAGE: "No open timer session matches.",
    TIMER_SESSION_NO_LONGER_RUNNING_MESSAGE: "The timer session is no longer running.",
    TIMER_TASK_UNAVAILABLE_MESSAGE: "The task is not available.",

    createProject: createProjectInApplication,
    updateProjectStatus: notReachedService("updateProjectStatus"),
    archiveProject: notReachedService("archiveProject"),
    unarchiveProject: notReachedService("unarchiveProject"),

    createGoal: notReachedService("createGoal"),
    updateGoalStatus: notReachedService("updateGoalStatus"),
    updateGoalHealth: notReachedService("updateGoalHealth"),
    updateGoalNextStep: notReachedService("updateGoalNextStep"),
    archiveGoal: notReachedService("archiveGoal"),
    unarchiveGoal: notReachedService("unarchiveGoal"),

    createTask: createTaskInApplication,
    updateTask: notReachedService("updateTask"),
    getTaskReadModel: getTaskReadModelInApplication,
    pinTask: notReachedService("pinTask"),
    unpinTask: notReachedService("unpinTask"),
    archiveTask: notReachedService("archiveTask"),
    unarchiveTask: notReachedService("unarchiveTask"),
    createTaskReminder: notReachedService("createTaskReminder"),
    cancelTaskReminder: notReachedService("cancelTaskReminder"),

    createInboxItem: vi.fn(async (actor: { userId: string }, repository: { createInboxItem: (a: { userId: string }, i: StoreRow) => Promise<StoreRow & { ok: boolean; value?: StoreRow }> }, input: StoreRow) => {
      const result = await repository.createInboxItem(actor, {
        title: input.title, body: input.body ?? null, type: input.type ?? "idea",
        projectId: input.projectId ?? null, priority: input.priority ?? null,
        tags: input.tags ?? [], ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
      });
      return result.ok ? storeData(result.value) : { ok: false, errorMessage: "Unable to create idea right now." };
    }),
    listInboxItems: vi.fn(async (actor: { userId: string }, repository: { listInboxItems: (a: { userId: string }, q?: StoreRow) => Promise<StoreRow & { ok: boolean; value?: StoreRow[] }> }, query?: StoreRow) => {
      const result = await repository.listInboxItems(actor, query);
      return result.ok ? storeData(result.value) : { ok: false, errorMessage: "Unable to load ideas right now." };
    }),

    getTodayPlan: getTodayPlanInApplication,
    planTaskForToday: planTaskForTodayInApplication,
    removeTaskFromToday: notReachedService("removeTaskFromToday"),
    updateTodayTaskStatus: notReachedService("updateTodayTaskStatus"),
    clearCompletedToday: clearCompletedTodayInApplication,
    previewTodayPlanChanges: vi.fn(async (actor: { userId: string }, _deps: unknown, input: { date?: string }) => {
      const date = input.date ?? nowIso().slice(0, 10);
      const rows = (store().tables.get("tasks") ?? []).filter(
        (row) => row.owner_user_id === actor.userId && row.planned_for_date === date,
      );
      return storeData({
        date,
        timezone: "UTC",
        stays: rows.map((row) => ({
          taskId: row.id, title: row.title, status: row.status, priority: row.priority ?? "medium",
          estimateMinutes: row.estimate_minutes ?? null, blockId: null,
        })),
        moves: [],
        conflicts: [],
        summary: {
          staysCount: rows.length, addsCount: 0, removesCount: 0, blockMovesCount: 0,
          conflictCount: 0, currentEstimateMinutes: 0, projectedEstimateMinutes: 0, availableBlockMinutes: 360,
        },
        planFingerprint: "e2e-preview-fingerprint",
      });
    }),
    applyTodayPlanChanges: vi.fn(async (actor: { userId: string }, _deps: unknown, input: { date?: string; addTaskIds?: string[]; removeTaskIds?: string[] }) => {
      const date = input.date ?? nowIso().slice(0, 10);
      const rows = store().tables.get("tasks") ?? [];
      const addedTaskIds: string[] = [];
      const removedTaskIds: string[] = [];
      for (const taskId of input.addTaskIds ?? []) {
        const row = rows.find((candidate) => candidate.owner_user_id === actor.userId && candidate.id === taskId);
        if (row) { row.planned_for_date = date; addedTaskIds.push(taskId); }
      }
      for (const taskId of input.removeTaskIds ?? []) {
        const row = rows.find((candidate) => candidate.owner_user_id === actor.userId && candidate.id === taskId);
        if (row) { row.planned_for_date = null; removedTaskIds.push(taskId); }
      }
      if (addedTaskIds.length || removedTaskIds.length) {
        store().mutations.push({ table: "tasks", op: "update", patch: { planned_for_date: date }, rowIds: [] });
      }
      return storeData({ date, applied: { addedTaskIds, removedTaskIds, blockAssignments: [] }, skippedTaskIds: [] });
    }),
    changeWorkBlockStatus: notReachedService("changeWorkBlockStatus"),
    addTodayMeeting: notReachedService("addTodayMeeting"),
    getDailySchedule: vi.fn(async () => storeData({ blocks: [], assignments: [], projected: false })),

    logPastTaskSession: notReachedService("logPastTaskSession"),
    updateTaskSessionTiming: notReachedService("updateTaskSessionTiming"),
    startTaskSession: startTaskSessionInApplication,
    stopTaskSession: stopTaskSessionInApplication,
  };
}

export class FakeSupabaseProjectsRepository {
  constructor(private readonly client: SupabaseClient<McpDatabase>) {}

  async getProjectBySlug(
    actor: { userId: string },
    slug: string,
  ): Promise<{ ok: true; value: StoreRow | null }> {
    const rows = requireCurrentE2eStore().tables.get("projects") ?? [];
    const row = rows.find(
      (candidate) => candidate.owner_user_id === actor.userId && candidate.slug === slug,
    );
    return { ok: true, value: row ?? null };
  }

  async createProject(
    actor: { userId: string },
    input: { name: string; slug: string; description: string | null },
  ): Promise<{ ok: true; value: null }> {
    const row = requireCurrentE2eStore().seed("projects", {
      owner_user_id: actor.userId,
      name: input.name,
      slug: input.slug,
      description: input.description,
    });
    requireCurrentE2eStore().mutations.push({ table: "projects", op: "insert", rowIds: [row.id] });
    return { ok: true, value: null };
  }

  async updateProjectStatus(
    actor: { userId: string },
    input: { projectId: string; status: string },
  ): Promise<{ ok: true; value: StoreRow | null }> {
    const rows = requireCurrentE2eStore().tables.get("projects") ?? [];
    const row = rows.find(
      (candidate) => candidate.owner_user_id === actor.userId && candidate.id === input.projectId,
    );
    if (!row) return { ok: true, value: null };
    row.status = input.status;
    return { ok: true, value: { ...row } };
  }

  rawClient(): SupabaseClient<McpDatabase> {
    return this.client;
  }
}

export class FakeSupabaseTasksRepository {
  constructor(private readonly client: SupabaseClient<McpDatabase>) {}

  rawClient(): SupabaseClient<McpDatabase> {
    return this.client;
  }

  async getScope(actor: { userId: string }) {
    const store = requireCurrentE2eStore();
    return {
      ok: true as const,
      value: {
        projectIds: (store.tables.get("projects") ?? [])
          .filter((row) => row.owner_user_id === actor.userId)
          .map((row) => row.id as string),
        goals: (store.tables.get("goals") ?? [])
          .filter((row) => row.owner_user_id === actor.userId)
          .map((row) => ({ id: row.id as string, projectId: row.project_id as string })),
      },
    };
  }

  async createTask(actor: { userId: string }, input: StoreRow) {
    const row = requireCurrentE2eStore().seed("tasks", {
      owner_user_id: actor.userId,
      project_id: input.projectId,
      goal_id: input.goalId,
      title: input.title,
      description: input.description,
      blocked_reason: input.blockedReason,
      status: input.status,
      priority: input.priority,
      due_date: input.dueDate,
      estimate_minutes: input.estimateMinutes,
      scheduled_start_at: input.scheduledStartAt ?? null,
      scheduled_end_at: input.scheduledEndAt ?? null,
      calendar_sync_enabled: input.calendarSyncEnabled ?? false,
      calendar_reminder_minutes: input.calendarReminderMinutes ?? 10,
    });
    return { ok: true as const, value: taskRecord(row) };
  }

  async getTask(actor: { userId: string }, taskId: string) {
    const row = ownedTask(actor.userId, taskId);
    return { ok: true as const, value: row ? taskRecord(row) : null };
  }

  async setPlannedDate(actor: { userId: string }, input: { taskId: string; plannedForDate: string | null }) {
    const row = ownedTask(actor.userId, input.taskId);
    if (!row) return { ok: false as const, error: { code: "not_found" as const } };
    row.planned_for_date = input.plannedForDate;
    requireCurrentE2eStore().mutations.push({ table: "tasks", op: "update", patch: { planned_for_date: input.plannedForDate }, rowIds: [row.id] });
    return { ok: true as const, value: taskRecord(row) };
  }

  async clearCompletedPlannedDate(actor: { userId: string }, input: { plannedForDate: string }) {
    const rows = requireCurrentE2eStore().tables.get("tasks") ?? [];
    const cleared = rows.filter((row) => row.owner_user_id === actor.userId && row.status === "completed" && row.planned_for_date === input.plannedForDate);
    for (const row of cleared) row.planned_for_date = null;
    requireCurrentE2eStore().mutations.push({ table: "tasks", op: "update", patch: { planned_for_date: null }, rowIds: cleared.map((row) => row.id) });
    return { ok: true as const, value: cleared.length };
  }
}

export class FakeSupabaseGoalsRepository {
  constructor(private readonly client: SupabaseClient<McpDatabase>) {}

  rawClient(): SupabaseClient<McpDatabase> {
    return this.client;
  }
}

export class FakeSupabaseTodayReadPort {
  constructor(private readonly client: SupabaseClient<McpDatabase>) {}

  rawClient(): SupabaseClient<McpDatabase> {
    return this.client;
  }

  async listBlocks() {
    return { ok: true as const, value: [] };
  }

  async listRoutine() {
    return { ok: true as const, value: [] };
  }

  async listSelectedTasks(
    actor: { userId: string },
    input: { today: string },
  ): Promise<{ ok: true; value: StoreRow[] }> {
    const rows = requireCurrentE2eStore().tables.get("tasks") ?? [];
    return {
      ok: true,
      value: rows.filter(
        (row) => row.owner_user_id === actor.userId && row.planned_for_date === input.today,
      ),
    };
  }

  async listPinnedSuggestions(
    actor: { userId: string },
    input: { limit: number },
  ): Promise<{ ok: true; value: StoreRow[] }> {
    void actor;
    void input;
    return { ok: true, value: [] };
  }

  async listInProgressSuggestions(
    actor: { userId: string },
    input: { limit: number },
  ): Promise<{ ok: true; value: StoreRow[] }> {
    void actor;
    void input;
    return { ok: true, value: [] };
  }

  async getTodayTimerSnapshot(
    actor: { userId: string },
    input: { nowIso: string; windowStartIso: string },
  ): Promise<{ ok: true; value: { activeTimer: null; trackedTodaySeconds: number } }> {
    void actor;
    void input;
    return { ok: true, value: { activeTimer: null, trackedTodaySeconds: 0 } };
  }
}

export class FakeSupabaseTimeContextRepository {
  constructor(private readonly client: SupabaseClient<McpDatabase>) {}

  async getTimezone(_actor: { userId: string }): Promise<{ ok: true; value: null }> {
    void _actor;
    return { ok: true, value: null };
  }

  async setTimezone(
    _actor: { userId: string },
    timezone: string,
  ): Promise<{ ok: true; value: string }> {
    return { ok: true, value: timezone };
  }
}

function inboxRecordFromRow(row: StoreRow): StoreRow {
  const project = (requireCurrentE2eStore().tables.get("projects") ?? []).find(
    (candidate) => candidate.id === row.project_id,
  );
  return {
    id: row.id as string,
    title: row.title as string,
    body: (row.body as string | null) ?? null,
    status: row.status as string,
    type: row.type as string,
    projectId: (row.project_id as string | null) ?? null,
    priority: (row.priority as string | null) ?? null,
    tags: Array.isArray(row.tags) ? [...(row.tags as string[])] : [],
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    projectName: (project?.name as string | undefined) ?? null,
  };
}

/** Store-backed inbox fake mirroring SupabaseInboxRepository semantics. */
export class FakeSupabaseInboxRepository {
  constructor(private readonly client: SupabaseClient<McpDatabase>) { void this.client; }

  private rowsFor(actor: { userId: string }): StoreRow[] {
    return (requireCurrentE2eStore().tables.get("idea_notes") ?? []).filter(
      (row) => row.owner_user_id === actor.userId,
    );
  }

  async getScope(actor: { userId: string }) {
    return {
      ok: true as const,
      value: {
        projectIds: (requireCurrentE2eStore().tables.get("projects") ?? [])
          .filter((row) => row.owner_user_id === actor.userId)
          .map((row) => row.id as string),
      },
    };
  }

  async listInboxItems(actor: { userId: string }, query: StoreRow = {}) {
    let rows = this.rowsFor(actor);
    if (!query.status) {
      const view = (query.view as string | undefined) ?? "active";
      const statuses = view === "archived"
        ? ["archived"]
        : view === "all"
          ? ["inbox", "reviewing", "planned", "archived"]
          : ["inbox", "reviewing", "planned"];
      rows = rows.filter((row) => statuses.includes(String(row.status)));
    }
    if (query.status) rows = rows.filter((row) => row.status === query.status);
    if (query.search) {
      const needle = String(query.search).toLowerCase();
      rows = rows.filter((row) => String(row.title).toLowerCase().includes(needle) || String(row.body ?? "").toLowerCase().includes(needle));
    }
    if (query.type) rows = rows.filter((row) => row.type === query.type);
    if (query.projectId) rows = rows.filter((row) => row.project_id === query.projectId);
    if (query.priority) rows = rows.filter((row) => row.priority === query.priority);
    if (query.tag) rows = rows.filter((row) => Array.isArray(row.tags) && (row.tags as string[]).includes(String(query.tag)));
    const limit = typeof query.limit === "number"
      ? Math.min(Math.max(Math.trunc(query.limit), 1), 240)
      : 240;
    rows = [...rows].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, limit);
    return { ok: true as const, value: rows.map(inboxRecordFromRow) };
  }

  async listProjectOptions(actor: { userId: string }) {
    return {
      ok: true as const,
      value: (requireCurrentE2eStore().tables.get("projects") ?? [])
        .filter((row) => row.owner_user_id === actor.userId)
        .map((row) => ({ id: row.id as string, name: row.name as string })),
    };
  }

  async getInboxItem(actor: { userId: string }, id: string) {
    const row = this.rowsFor(actor).find((candidate) => candidate.id === id);
    return { ok: true as const, value: row ? inboxRecordFromRow(row) : null };
  }

  async getInboxIdempotencyEntry(actor: { userId: string }, key: string) {
    const row = (requireCurrentE2eStore().tables.get("inbox_idempotency_keys") ?? []).find(
      (candidate) => candidate.owner_user_id === actor.userId && candidate.key === key,
    );
    return {
      ok: true as const,
      value: row ? { inboxItemId: row.inbox_item_id as string, fingerprint: (row.fingerprint as string | null) ?? null } : null,
    };
  }

  async getInboxItemByIdempotencyKey(actor: { userId: string }, key: string) {
    const entry = await this.getInboxIdempotencyEntry(actor, key);
    if (!entry.value) return { ok: true as const, value: null };
    return this.getInboxItem(actor, entry.value.inboxItemId);
  }

  async createInboxItem(actor: { userId: string }, input: StoreRow) {
    const store = requireCurrentE2eStore();
    const idempotencyKey = (input.idempotencyKey as string | undefined) ?? null;
    if (idempotencyKey) {
      const existing = await this.getInboxItemByIdempotencyKey(actor, idempotencyKey);
      if (existing.value) return { ok: true as const, value: existing.value };
    }
    const row = store.seed("idea_notes", {
      ...(input.id ? { id: input.id } : {}),
      owner_user_id: actor.userId,
      title: input.title,
      body: input.body ?? null,
      status: "inbox",
      type: input.type,
      project_id: input.projectId ?? null,
      priority: input.priority ?? null,
      tags: input.tags ?? [],
    });
    store.mutations.push({ table: "idea_notes", op: "insert", rowIds: [row.id] });
    if (idempotencyKey) {
      store.seed("inbox_idempotency_keys", {
        owner_user_id: actor.userId,
        key: idempotencyKey,
        inbox_item_id: row.id,
        fingerprint: input.fingerprint ?? null,
      });
    }
    return { ok: true as const, value: inboxRecordFromRow(row) };
  }
}

/** Store-backed friction fake mirroring SupabaseFrictionRepository. */
export class FakeSupabaseFrictionRepository {
  constructor(private readonly client: SupabaseClient<McpDatabase>) { void this.client; }

  async listTasks(actor: { userId: string }) {
    const rows = (requireCurrentE2eStore().tables.get("tasks") ?? []).filter((row) => row.owner_user_id === actor.userId);
    return {
      ok: true as const,
      value: rows.map((row) => ({
        id: String(row.id), title: String(row.title), blockedReason: (row.blocked_reason as string | null) ?? null,
        status: String(row.status), updatedAt: String(row.updated_at), projectId: String(row.project_id),
        goalId: (row.goal_id as string | null) ?? null, archivedAt: (row.archived_at as string | null) ?? null,
      })),
    };
  }

  async listGoals(actor: { userId: string }) {
    const rows = (requireCurrentE2eStore().tables.get("goals") ?? []).filter((row) => row.owner_user_id === actor.userId);
    return {
      ok: true as const,
      value: rows.map((row) => ({
        id: String(row.id), title: String(row.title), status: String(row.status),
        updatedAt: String(row.updated_at), projectId: String(row.project_id),
      })),
    };
  }
}

/** Store-backed execution-evidence fake bounded to the supplied window. */
export class FakeSupabaseExecutionEvidenceRepository {
  constructor(private readonly client: SupabaseClient<McpDatabase>) { void this.client; }

  async listSessionsForWindow(
    actor: { userId: string },
    window: { startIso: string; endIso: string },
    options: { limit?: number | null } = {},
  ) {
    const store = requireCurrentE2eStore();
    const tasks = new Map(((store.tables.get("tasks") ?? [])).map((row) => [row.id, row]));
    const projects = new Map(((store.tables.get("projects") ?? [])).map((row) => [row.id, row]));
    const rows = (store.tables.get("task_sessions") ?? [])
      .filter((row) => row.owner_user_id === actor.userId
        && String(row.started_at) < window.endIso
        && (row.ended_at == null || String(row.ended_at) >= window.startIso))
      .sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)));
    const limited = options.limit === null || options.limit === undefined ? rows : rows.slice(0, options.limit);
    return {
      ok: true as const,
      value: limited.map((row) => {
        const task = tasks.get(row.task_id);
        const project = task ? projects.get(task.project_id) : undefined;
        return {
          id: String(row.id),
          task_id: String(row.task_id),
          started_at: String(row.started_at),
          ended_at: (row.ended_at as string | null) ?? null,
          duration_seconds: (row.duration_seconds as number | null) ?? null,
          work_block_id: (row.work_block_id as string | null) ?? null,
          tasks: task
            ? {
                id: String(task.id),
                title: (task.title as string | undefined) ?? null,
                project_id: (task.project_id as string | undefined) ?? null,
                goal_id: (task.goal_id as string | undefined) ?? null,
                estimate_minutes: (task.estimate_minutes as number | undefined) ?? null,
                projects: project
                  ? { id: String(project.id), name: (project.name as string | undefined) ?? null, slug: (project.slug as string | undefined) ?? null }
                  : null,
                goals: null,
              }
            : null,
        };
      }),
    };
  }
}

export class FakeSupabaseTimerSessionRepository {
  constructor(private readonly client: SupabaseClient<McpDatabase>) {}

  rawClient(): SupabaseClient<McpDatabase> {
    return this.client;
  }

  async listSessions(actor: { userId: string }, input: import("@ega/application").TimerSessionFilters) {
    const rows = requireCurrentE2eStore().tables.get("task_sessions") ?? [];
    const tasks = requireCurrentE2eStore().tables.get("tasks") ?? [];
    return { ok: true as const, value: rows.filter((row) => row.owner_user_id === actor.userId
      && (input.includeClosed || row.ended_at == null)
      && (!input.taskId || row.task_id === input.taskId)
      && (!input.projectId || tasks.some((task) => task.id === row.task_id && task.project_id === input.projectId))
      && (!input.endUtcIso || String(row.started_at) < input.endUtcIso)
      && (!input.startUtcIso || row.ended_at == null || String(row.ended_at) >= input.startUtcIso))
      .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)) || String(b.id).localeCompare(String(a.id)))
      .slice(0, input.limit).map(timerRecord) };
  }

  async listOpenSessions(actor: { userId: string }): Promise<{ ok: true; value: StoreRow[] }> {
    const rows = requireCurrentE2eStore().tables.get("task_sessions") ?? [];
    return {
      ok: true,
      value: rows.filter((row) => row.owner_user_id === actor.userId && row.ended_at == null).map(timerRecord),
    };
  }

  async listRecentSessions(
    actor: { userId: string },
    input: { limit?: number },
  ): Promise<{ ok: true; value: StoreRow[] }> {
    const rows = requireCurrentE2eStore().tables.get("task_sessions") ?? [];
    const closed = rows.filter((row) => row.owner_user_id === actor.userId && row.ended_at != null);
    return { ok: true, value: closed.slice(0, input?.limit ?? 25).map(timerRecord) };
  }

  async getStartableTask(actor: { userId: string }, input: { taskId: string }) {
    const task = ownedTask(actor.userId, input.taskId);
    return { ok: true as const, value: task ? { eligible: true, reason: null, taskTitle: task.title as string } : null };
  }

  async getLoggableTask(actor: { userId: string }, input: { taskId: string }) {
    return this.getStartableTask(actor, input);
  }

  async insertCompletedSessions(actor: { userId: string }, input: {
    taskId: string; segments: readonly import("@ega/application").CompletedSessionTiming[];
    mcpOperationId?: string; mcpClientId?: string;
  }) {
    const store = requireCurrentE2eStore();
    const replay = input.mcpOperationId && input.mcpClientId ? await this.findSessionByOperation(actor, {
      mcpOperationId: input.mcpOperationId, mcpClientId: input.mcpClientId,
    }) : null;
    if (replay?.value) return replay;
    const rows = input.segments.map((segment, index) => store.seed("task_sessions", {
      owner_user_id: actor.userId, task_id: input.taskId,
      started_at: segment.startedAtIso, ended_at: segment.endedAtIso,
      duration_seconds: segment.durationSeconds, handoff_note: segment.handoffNote ?? null,
      ...(index === 0 ? { mcp_operation_id: input.mcpOperationId, mcp_client_id: input.mcpClientId } : {}),
    }));
    store.mutations.push({ table: "task_sessions", op: "insert", rowIds: rows.map(row => row.id) });
    return { ok: true as const, value: timerRecord(rows[0]) };
  }

  async updateCompletedSession(actor: { userId: string }, input: import("@ega/application").CompletedSessionTiming & { sessionId: string }) {
    const store = requireCurrentE2eStore();
    const row = (store.tables.get("task_sessions") ?? []).find(candidate => candidate.id === input.sessionId && candidate.owner_user_id === actor.userId && candidate.ended_at != null);
    if (!row) return { ok: true as const, value: null };
    Object.assign(row, { started_at: input.startedAtIso, ended_at: input.endedAtIso, duration_seconds: input.durationSeconds,
      ...(input.handoffNote !== undefined ? { handoff_note: input.handoffNote } : {}), });
    store.mutations.push({ table: "task_sessions", op: "update", rowIds: [row.id] });
    return { ok: true as const, value: timerRecord(row) };
  }

  async findSessionByOperation(
    actor: { userId: string },
    input: { mcpOperationId: string; mcpClientId: string },
  ) {
    const row = (requireCurrentE2eStore().tables.get("task_sessions") ?? []).find(
      (candidate) => candidate.owner_user_id === actor.userId
        && candidate.mcp_client_id === input.mcpClientId
        && candidate.mcp_operation_id === input.mcpOperationId,
    );
    return { ok: true as const, value: row ? timerRecord(row) : null };
  }

  async findSessionById(actor: { userId: string }, input: { sessionId: string }) {
    const row = (requireCurrentE2eStore().tables.get("task_sessions") ?? []).find(
      (candidate) => candidate.owner_user_id === actor.userId && candidate.id === input.sessionId,
    );
    return { ok: true as const, value: row ? timerRecord(row) : null };
  }

  async findOverlappingSession(
    actor: { userId: string },
    input: { startedAtIso: string; endedAtIso: string; excludeSessionId?: string },
  ) {
    const start = Date.parse(input.startedAtIso);
    const end = Date.parse(input.endedAtIso);
    const row = (requireCurrentE2eStore().tables.get("task_sessions") ?? []).find((candidate) =>
      candidate.owner_user_id === actor.userId
      && candidate.id !== input.excludeSessionId
      && Date.parse(String(candidate.started_at)) < end
      && (candidate.ended_at == null || Date.parse(String(candidate.ended_at)) > start));
    return { ok: true as const, value: row ? timerRecord(row) : null };
  }

  async insertOpenSession(
    actor: { userId: string },
    input: {
      taskId: string;
      startedAtIso: string;
      mcpOperationId?: string;
      mcpClientId?: string;
    },
  ) {
    const store = requireCurrentE2eStore();
    const rows = store.tables.get("task_sessions") ?? [];
    const existing = input.mcpOperationId && input.mcpClientId
      ? rows.find(
          (candidate) => candidate.owner_user_id === actor.userId
            && candidate.mcp_client_id === input.mcpClientId
            && candidate.mcp_operation_id === input.mcpOperationId,
        )
      : undefined;
    if (existing) return { ok: true as const, value: timerRecord(existing) };

    if (rows.some((candidate) => candidate.owner_user_id === actor.userId && candidate.ended_at == null)) {
      return { ok: false as const, error: { code: "conflict" as const } };
    }

    const row = store.seed("task_sessions", {
      owner_user_id: actor.userId,
      task_id: input.taskId,
      started_at: input.startedAtIso,
      mcp_operation_id: input.mcpOperationId,
      mcp_client_id: input.mcpClientId,
    });
    store.mutations.push({ table: "task_sessions", op: "insert", rowIds: [row.id] });
    return { ok: true as const, value: timerRecord(row) };
  }

  async finalizeOpenSession(actor: { userId: string }, input: { sessionId: string; endedAtIso: string; durationSeconds: number; handoffNote?: string | null }) {
    const row = (requireCurrentE2eStore().tables.get("task_sessions") ?? []).find(
      (candidate) => candidate.owner_user_id === actor.userId && candidate.id === input.sessionId && candidate.ended_at == null,
    );
    if (!row) return { ok: true as const, value: false };
    row.ended_at = input.endedAtIso;
    row.duration_seconds = input.durationSeconds;
    if (input.handoffNote !== undefined) row.handoff_note = input.handoffNote;
    return { ok: true as const, value: true };
  }
}

/**
 * Store-backed analytics fakes for the E2E harness (Slice 6). They mirror the
 * production adapters' owner/window bounds over seeded tables; canonical
 * aggregation still lives in @ega/application. Drilldown day/week matching in
 * this fake is UTC-date based — production timezone splitting is proved by
 * the application/data-access suites.
 */
function fakeOwned(store: McpE2eStore, table: string, ownerUserId: string): StoreRow[] {
  return (store.tables.get(table) ?? []).filter((row) => row.owner_user_id === ownerUserId);
}

export class FakeSupabaseWorkAnalyticsRepository {
  constructor(private readonly client: SupabaseClient<McpDatabase>) { void this.client; }

  async listWorkAnalyticsData(actor: { userId: string }, query: {
    actor: string; startUtcIso: string; endUtcIso: string; previousStartUtcIso: string;
    startDate: string; endDateExclusive: string; includeCheckins?: boolean;
  }) {
    const store = requireCurrentE2eStore();
    const sessions = fakeOwned(store, "task_sessions", actor.userId)
      .filter((row) => String(row.started_at) < query.endUtcIso
        && (row.ended_at == null || String(row.ended_at) >= query.previousStartUtcIso)
        && (query.actor !== "owner" || row.actor_kind == null || row.actor_kind === "owner"))
      .map((row) => ({
        id: String(row.id), taskId: String(row.task_id), workBlockId: (row.work_block_id as string | null) ?? null,
        startedAtIso: String(row.started_at), endedAtIso: (row.ended_at as string | null) ?? null,
        actorKind: typeof row.actor_kind === "string" ? row.actor_kind : "owner",
      }));
    const tasks = fakeOwned(store, "tasks", actor.userId).map((row) => ({
      id: String(row.id), title: (row.title as string | null) ?? null,
      projectId: (row.project_id as string | null) ?? null, goalId: (row.goal_id as string | null) ?? null,
      estimateMinutes: (row.estimate_minutes as number | null) ?? null,
      status: typeof row.status === "string" ? row.status : "todo",
      blockedReason: (row.blocked_reason as string | null) ?? null,
      dueDate: (row.due_date as string | null) ?? null,
      createdAtIso: String(row.created_at), archivedAtIso: (row.archived_at as string | null) ?? null,
    }));
    const statusEvents = fakeOwned(store, "task_status_events", actor.userId)
      .filter((row) => ["done", "complete", "completed"].includes(String(row.to_status))
        && String(row.occurred_at) >= query.previousStartUtcIso && String(row.occurred_at) < query.endUtcIso)
      .map((row) => ({ taskId: (row.task_id as string | null) ?? null, toStatus: String(row.to_status), occurredAtIso: String(row.occurred_at) }));
    const workBlocks = fakeOwned(store, "daily_work_blocks", actor.userId)
      .filter((row) => row.kind === "core" && String(row.local_date) >= query.startDate && String(row.local_date) < query.endDateExclusive)
      .map((row) => ({ id: String(row.id), localDate: String(row.local_date), kind: String(row.kind), status: String(row.status), budgetMinutes: Number(row.budget_minutes ?? 0) }));
    const checkins = query.includeCheckins === false ? [] : fakeOwned(store, "daily_checkins", actor.userId)
      .filter((row) => String(row.local_date) >= query.startDate && String(row.local_date) < query.endDateExclusive)
      .map((row) => ({ localDate: String(row.local_date), overtimeMinutes: (row.overtime_minutes as number | null) ?? null, overtimeReason: (row.overtime_reason as string | null) ?? null, personalMinutes: (row.personal_minutes as number | null) ?? null }));
    const projects = fakeOwned(store, "projects", actor.userId).map((row) => ({ id: String(row.id), label: String(row.name ?? "Project"), areaId: (row.area_id as string | null) ?? null }));
    const goals = fakeOwned(store, "goals", actor.userId).map((row) => ({ id: String(row.id), label: String(row.title ?? "Goal") }));
    const areas = query.includeCheckins === false ? [] : fakeOwned(store, "areas", actor.userId).map((row) => ({ id: String(row.id), label: String(row.name ?? "Area") }));
    return { ok: true as const, value: { sessions, tasks, statusEvents, workBlocks, checkins, projects, goals, areas } };
  }

  async listWorkDrilldownSlice(actor: { userId: string }, query: {
    window: { startUtcIso: string; endUtcIso: string; nowIso: string; includeCheckins?: boolean; actor: string };
    drilldown: { kind: string; localDate?: string; weekStart?: string; id?: string };
    limit: number;
  }) {
    const dataResult = await this.listWorkAnalyticsData(actor, {
      actor: query.window.actor, startUtcIso: query.window.startUtcIso, endUtcIso: query.window.endUtcIso,
      previousStartUtcIso: query.window.startUtcIso, startDate: "0000-01-01", endDateExclusive: "9999-12-31",
      includeCheckins: query.window.includeCheckins,
    });
    if (!dataResult.ok) return dataResult;
    const { sessions, tasks, projects, goals } = dataResult.value;
    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const projectById = new Map(projects.map((p) => [p.id, p]));
    const goalById = new Map(goals.map((g) => [g.id, g]));
    const d = query.drilldown;
    const matched = sessions.filter((s) => {
      const day = s.startedAtIso.slice(0, 10);
      const task = taskById.get(s.taskId);
      switch (d.kind) {
        case "day": return day === d.localDate;
        case "project": return task?.projectId === d.id;
        case "goal": return task?.goalId === d.id;
        case "area": return (task?.projectId ? projectById.get(task.projectId)?.areaId : undefined) === d.id;
        default: return true;
      }
    });
    const limit = Math.max(1, Math.min(500, Math.floor(query.limit) || 1));
    const rows = matched.slice(0, limit).map((s) => {
      const task = taskById.get(s.taskId);
      return {
        id: s.id, taskId: s.taskId, taskTitle: task?.title ?? null,
        projectId: task?.projectId ?? null, projectLabel: task?.projectId ? projectById.get(task.projectId)?.label ?? null : null,
        goalId: task?.goalId ?? null, goalLabel: task?.goalId ? goalById.get(task.goalId)?.label ?? null : null,
        startedAtIso: s.startedAtIso, endedAtIso: s.endedAtIso,
        durationSeconds: s.endedAtIso ? Math.max(0, Math.floor((Date.parse(s.endedAtIso) - Date.parse(s.startedAtIso)) / 1000)) : 0,
        actorKind: s.actorKind,
      };
    });
    return { ok: true as const, value: { rows, hasMore: matched.length > limit, limit } };
  }
}

export class FakeSupabaseMoneyAnalyticsRepository {
  constructor(private readonly client: SupabaseClient<McpDatabase>) { void this.client; }

  private mapMovement(row: StoreRow) {
    return {
      id: String(row.id), bookingDate: String(row.booking_date), kind: row.kind, direction: row.direction,
      amountMinor: Number(row.amount_minor), currency: row.currency, category: row.category ?? null,
      itemLabel: row.item_label ?? null, merchant: row.merchant ?? null, needVsWant: row.need_vs_want ?? null,
      paymentMethod: row.payment_method ?? null, purpose: row.purpose ?? null,
      countsInDaily: row.counts_in_daily !== false, periodId: row.period_id ?? null, deletedAtIso: row.deleted_at ?? null,
    };
  }

  async listMoneyAnalyticsData(actor: { userId: string }, window: { mode: string; endDateExclusive: string; startDate?: string; previousStartDate?: string }) {
    const store = requireCurrentE2eStore();
    const periods = (store.tables.get("money_periods") ?? []).filter((r) => r.owner_user_id === actor.userId)
      .map((r) => ({ id: String(r.id), startDate: String(r.start_date), endDate: String(r.end_date), activeDate: String(r.active_date), timezone: String(r.timezone), lifecycle: r.lifecycle, initialization: r.initialization, openingMovementId: r.opening_movement_id ?? null }));
    const movements = fakeOwned(store, "personal_expenses", actor.userId)
      .filter((r) => r.deleted_at == null && r.kind !== "opening" && String(r.booking_date) < window.endDateExclusive
        && (window.mode !== "calendar" || String(r.booking_date) >= (window.previousStartDate ?? "")))
      .map((r) => this.mapMovement(r));
    const budgetPlans = fakeOwned(store, "money_budget_plans", actor.userId).map((r) => ({
      id: String(r.id), periodId: String(r.period_id), allocations: (r.allocations as Record<string, number>) ?? {},
      savingsTargetMinor: r.savings_target_minor ?? null, emergencyTargetMinor: r.emergency_target_minor ?? null,
      coffeeWeeklySpendLimitMinor: r.coffee_weekly_spend_limit_minor ?? null, coffeeWeeklyVisitLimit: r.coffee_weekly_visit_limit ?? null,
    }));
    const dayCloses = fakeOwned(store, "money_day_closes", actor.userId).map((r) => ({ id: String(r.id), periodId: String(r.period_id), closeDate: String(r.close_date), snapshot: r.snapshot }));
    const coffeeVisits = fakeOwned(store, "money_coffee_visits", actor.userId).map((r) => ({ id: String(r.id), localDate: String(r.local_date), timezone: String(r.timezone), note: r.note ?? null }));
    const coffeeVisitLines = fakeOwned(store, "money_coffee_visit_lines", actor.userId).map((r) => ({ visitId: String(r.visit_id), expenseId: String(r.expense_id) }));
    const obligations = fakeOwned(store, "money_obligations", actor.userId).map((r) => ({
      id: String(r.id), kind: r.kind, description: String(r.description), amountMinor: Number(r.amount_minor),
      periodStart: String(r.period_start), periodEnd: String(r.period_end), dueDate: r.due_date ?? null,
      state: r.state, category: r.category ?? null, purpose: r.purpose ?? null, paymentExpenseId: r.payment_expense_id ?? null,
    }));
    return { ok: true as const, value: { periods, movements, budgetPlans, dayCloses, coffeeVisits, coffeeVisitLines, obligations, truncated: false } };
  }

  async listMoneyDrilldownSlice(actor: { userId: string }, input: {
    window: { mode: string; endDateExclusive: string; startDate?: string };
    drilldown: { kind: string; periodId?: string; localDate?: string; weekStart?: string; category?: string; label?: string };
    limit?: number;
  }) {
    const dataResult = await this.listMoneyAnalyticsData(actor, input.window);
    if (!dataResult.ok) return dataResult;
    const d = input.drilldown;
    const movements = dataResult.value.movements.filter((m) => {
      if (input.window.mode === "calendar" && input.window.startDate && m.bookingDate < input.window.startDate) return false;
      switch (d.kind) {
        case "period": return m.periodId === d.periodId;
        case "day": return m.bookingDate === d.localDate;
        case "week": return !!d.weekStart && m.bookingDate >= d.weekStart && m.bookingDate < new Date(Date.parse(`${d.weekStart}T00:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10);
        case "category": return m.kind === "expense" && m.category === d.category;
        case "merchant": return m.kind === "expense" && (m.merchant ?? m.itemLabel) === d.label;
        default: return true;
      }
    });
    const limit = Math.max(1, Math.min(500, Math.floor(input.limit ?? 50) || 50));
    return { ok: true as const, value: { rows: movements.slice(0, limit), hasMore: movements.length > limit } };
  }
}
