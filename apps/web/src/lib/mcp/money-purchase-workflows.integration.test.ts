import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";

import { createClient } from "@supabase/supabase-js";
import type { CallToolResult } from "@modelcontextprotocol/server";
import postgres from "postgres";
import { describe, expect, it } from "vitest";

import { writeMcpAuditEvent } from "./audit-repository";
import { createAuditedMcpReadHandlers } from "./audited-read-handlers";
import { createAuditedMcpWriteHandlers } from "./audited-write-handlers";
import { withEgaMcpAuth } from "./http-auth";
import { connectEgaMcpClient, E2E_MCP_URL } from "./mcp-e2e-harness";
import { createMcpRouteRuntime } from "./route-runtime";
import { registerMcpToolsForPrincipal } from "./server";
import { createWebMcpHandler } from "./web-transport-handler";
import { createMcpAuthInfo } from "./auth-info";
import type { McpDatabase } from "./mcp-database.types";
import { getPermissionsForProfile } from "./permissions";
import { createMcpReadToolHandlers } from "./read-tool-handlers";
import { listMcpGoals, listMcpProjects, listMcpTasks } from "./read-repository";
import { createMcpWriteToolHandlers } from "./write-tool-handlers";

const enabled = process.env.MONEY_PURCHASE_E2E === "1";
const resource = E2E_MCP_URL;

async function success(result: Promise<CallToolResult>) {
  const resolved = await result;
  expect(resolved.isError, JSON.stringify(resolved.structuredContent)).toBeFalsy();
  return resolved.structuredContent;
}

describe.skipIf(!enabled)("Money MCP purchases against the disposable backend", () => {
  it("previews, writes, searches, recovers, matches and reconciles real ledger rows", async () => {
    const root = new URL("../../../../../", import.meta.url);
    const { readLocalEnvironment } = createRequire(import.meta.url)(
      new URL("scripts/e2e/local-env.cjs", root).pathname,
    );
    const env = readLocalEnvironment();
    const command = process.env.E2E_SUPABASE_SUDO === "1" ? "sudo" : "supabase";
    const args = ["status", "--output", "json", "--workdir", ".e2e-local"];
    const { JWT_SECRET: jwtSecret } = JSON.parse(execFileSync(command,
      command === "sudo" ? ["-n", "supabase", ...args] : args,
      { cwd: root, stdio: ["ignore", "pipe", "ignore"] },
    ).toString());
    if (typeof jwtSecret !== "string") throw new Error("Disposable JWT signing key is missing.");

    const sql = postgres(env.DATABASE_URL, { max: 1, prepare: false });
    const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
    const createdUser = await admin.auth.admin.createUser({
      email: `money-proof-${randomUUID()}@example.test`, email_confirm: true,
    });
    if (!createdUser.data.user) {
      await sql.end();
      throw new Error("Could not create the disposable Money user.");
    }
    const ownerUserId = createdUser.data.user.id;
    const permissionProfile = "personal_operations_writer";
    const permissions = getPermissionsForProfile(permissionProfile);
    const createAuth = async () => {
      const oauthClientId = randomUUID();
      const grantId = randomUUID();
      await sql`insert into public.mcp_authorization_grants
        (id, owner_user_id, oauth_client_id, resource_uri, status, permission_profile, permissions, approved_at)
        values (${grantId}, ${ownerUserId}, ${oauthClientId}, ${resource}, 'active',
          ${permissionProfile}, ${sql.json(permissions)}, now())`;
      const encoded = [ { alg: "HS256", typ: "JWT" }, {
        sub: ownerUserId, role: "authenticated", aud: resource, client_id: oauthClientId,
        exp: Math.floor(Date.now() / 1000) + 600,
      } ].map((value) => Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
      const token = `${encoded}.${createHmac("sha256", jwtSecret).update(encoded).digest("base64url")}`;
      return createMcpAuthInfo(token, {
        ownerUserId, oauthClientId, grantId, permissionProfile, permissions, permissionsVersion: 1,
      });
    };

    const closeClients: Array<() => Promise<void>> = [];
    try {
      const auth = await createAuth();
      const createUserClient = (accessToken: string) => createClient<McpDatabase>(
        env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
        { accessToken: async () => accessToken },
      );
      const otherAuth = await createAuth();
      const audit = {
        createUserClient,
        consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
        writeAudit: writeMcpAuditEvent,
        nowMs: () => performance.now(),
        createRequestId: randomUUID,
      };
      const runtime = createMcpRouteRuntime({
        enabled: true, writesEnabled: true, resource, issuer: env.NEXT_PUBLIC_SUPABASE_URL,
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL, publishableKey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      }, {
        createReadHandlers: () => createAuditedMcpReadHandlers(createMcpReadToolHandlers({
          createUserClient, listProjects: listMcpProjects, listGoals: listMcpGoals, listTasks: listMcpTasks,
        }, true), audit),
        createWriteHandlers: () => createAuditedMcpWriteHandlers(
          createMcpWriteToolHandlers({ createUserClient }, true, resource), audit,
        ),
        registerToolsForPrincipal: registerMcpToolsForPrincipal,
        createTransportHandler: createWebMcpHandler,
        createTokenVerifier: () => async (_request, token) =>
          [auth, otherAuth].find((identity) => identity.token === token),
        wrapAuth: withEgaMcpAuth,
      });
      const primary = await connectEgaMcpClient(runtime, auth.token);
      closeClients.push(primary.close);
      const other = await connectEgaMcpClient(runtime, otherAuth.token);
      closeClients.push(other.close);
      const call = (name: string, args: Record<string, unknown> = {}) =>
        primary.client.callTool({ name, arguments: args });
      const now = new Date();
      const date = now.toISOString().slice(0, 10);
      const start = `${date.slice(0, 7)}-01`;
      const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
      const op = () => ({ operationId: randomUUID() });
      const key = () => ({ ...op(), idempotencyKey: randomUUID() });
      const settings = await success(call("ega_money_update_settings", {
        ...op(), startDate: start, endDate: end, activeDate: date, timezone: "UTC",
        opening: { amountMinor: 280300, source: "user_entered" },
      }));
      expect(settings).toMatchObject({ period: { startDate: start } });
      await success(call("ega_money_set_allocation", {
        ...op(), periodStartDate: start, periodEndDate: end, version: 0,
        savingsTargetMinor: 125000, emergencyTargetMinor: 0,
      }));
      const chat = await success(call("ega_money_create_obligation", {
        ...key(), kind: "bill", description: "ChatGPT", amountMinor: 24500,
        dueDate: date, stateEffectiveDate: date,
      })) as { obligation: { id: string; version: number } };
      const open = await success(call("ega_money_create_obligation", {
        ...key(), kind: "bill", description: "OpenCode", amountMinor: 10000,
      })) as { obligation: { id: string; version: number } };
      expect(open.obligation).toMatchObject({ dueDate: null });
      await success(call("ega_money_create_obligation", {
        ...key(), kind: "bill", description: "Other planned costs", amountMinor: 100400,
        dueDate: date, stateEffectiveDate: date,
      }));
      expect(await success(call("ega_money_obligation_summary", { cutoff: date }))).toMatchObject({
        summary: { outstandingMinor: 134900, undatedMinor: 10000, dueMinor: 124900 },
      });
      const summary = { currentTotalMinor: 280300, remainingPlannedCostsMinor: 134900,
        savingsGoalMinor: 125000, flexibleSpendingMinor: 20400 };
      expect(await success(call("ega_money_state", { mode: "today" }))).toMatchObject({ monthlySummary: summary });
      expect(await success(call("ega_money_preview_purchase", { amountMinor: 8000 }))).toMatchObject({
        monthlySummary: summary, flexibleAfterMinor: 12400, withinFlexibleBudget: true,
      });
      await success(call("ega_money_update_obligation", {
        ...op(), obligationId: open.obligation.id, version: open.obligation.version, dueDate: date,
      }));
      expect(await success(call("ega_money_state", { mode: "today" }))).toMatchObject({ monthlySummary: summary });

      const grocery = { category: "groceries", needVsWant: "need" as const };
      // The literal timestamp day differs from the UTC tracking day.
      const previousDay = new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
      const batch = { ...op(), occurredAt: `${previousDay}T23:30:00-01:00`, purchases: [
        { ...grocery, amountMinor: 1500, itemLabel: "Rice" },
        { ...grocery, amountMinor: 800, itemLabel: "Bread *" },
      ] };
      const batchResults = await Promise.all([
        success(call("ega_money_create_expenses", batch)),
        success(call("ega_money_create_expenses", batch)),
      ]);
      for (const result of batchResults) {
        expect(result).toMatchObject({ currentTotalMinor: 278000, expenses: [
          { itemLabel: "Rice", category: "groceries", bookingDate: date }, { itemLabel: "Bread *" },
        ] });
      }
      expect(batchResults.map((result) => (result as { replayed: boolean }).replayed).sort()).toEqual([false, true]);

      expect(await success(call("ega_money_operation_status", { operationId: batch.operationId }))).toMatchObject({
        operations: [{ status: "saved", result: { currentTotalMinor: 278000 } }],
      });
      expect(await success(other.client.callTool({ name: "ega_money_operation_status", arguments: { operationId: batch.operationId } }))).toMatchObject({ operations: [] });
      expect((await call("ega_money_create_expenses", { ...batch, purchases: batch.purchases.slice(1) })).isError).toBe(true);
      const list = await success(call("ega_money_ledger_list", { itemLabel: "riCe" })) as {
        expenses: { id: string; itemLabel: string; version: number }[];
      };
      expect(list.expenses).toMatchObject([{ itemLabel: "Rice" }]);
      expect(await success(call("ega_money_ledger_list", { itemLabel: "*" }))).toMatchObject({
        expenses: [{ itemLabel: "Bread *" }],
      });
      const rice = list.expenses[0];
      expect(await success(call("ega_money_update_expense", {
        ...op(), expenseId: rice.id, expectedVersion: rice.version, itemLabel: "Brown rice",
      }))).toMatchObject({ expense: { itemLabel: "Brown rice" }, currentTotalMinor: 278000 });

      expect(await success(call("ega_money_match_charge", {
        bookingDate: date, amountMinor: 24500, merchant: "ChatGPT",
      }))).toMatchObject({ suggestedObligationId: chat.obligation.id, requiresConfirmation: true });
      await success(call("ega_money_pay_obligation", {
        ...op(), obligationId: chat.obligation.id, version: chat.obligation.version, bookingDate: date,
        paymentMethod: "card", needVsWant: "need",
      }));
      expect(await success(call("ega_money_match_charge", {
        bookingDate: date, amountMinor: 24500, merchant: "ChatGPT",
      }))).toMatchObject({ suggestedObligationId: null, existingCharges: [{ note: "ChatGPT" }] });
      expect(await success(call("ega_money_reconcile", { observedTotalMinor: 251200 }))).toMatchObject({
        recordedTotalMinor: 253500, differenceMinor: -2300,
        recentMovements: expect.arrayContaining([expect.objectContaining({ amountMinor: 24500 })]),
        requiresConfirmation: true,
      });
      await success(call("ega_money_create_movement", {
        ...key(), kind: "reconciliation_adjustment", direction: "out", amountMinor: 2300, bookingDate: date,
        note: "Confirmed count",
      }));
      expect(await success(call("ega_money_reconcile", { observedTotalMinor: 251200 }))).toMatchObject({
        differenceMinor: 0, requiresConfirmation: false,
      });

      const rollback = { ...batch, ...op(), purchases: [
        { ...grocery, amountMinor: 555, itemLabel: "Rollback proof" }, batch.purchases[1],
      ] };
      expect(await success(call("ega_money_create_expense", {
        ...op(), ...grocery, idempotencyKey: `mcp-batch:${rollback.operationId}:2`,
        occurredAt: batch.occurredAt, amountMinor: 1,
      }))).toMatchObject({ expense: { itemLabel: null }, currentTotalMinor: 251199 });
      expect((await call("ega_money_create_expenses", rollback)).isError).toBe(true);
      expect(await success(call("ega_money_operation_status", { operationId: rollback.operationId }))).toMatchObject({
        operations: [], batchCanRetryWithSameArguments: true,
      });
      expect(await success(call("ega_money_ledger_list", { itemLabel: "Rollback proof" }))).toMatchObject({ expenses: [] });

      const historicalDate = new Date(Date.parse(start) - 15 * 86400000).toISOString().slice(0, 10);
      const historicalEnd = new Date(Date.parse(start) - 86400000).toISOString().slice(0, 10);
      const historicalPeriodId = randomUUID();
      // Seed a retained period with a different timezone in the disposable database.
      await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`insert into public.money_periods
          (id, owner_user_id, start_date, end_date, currency, timezone, active_date, lifecycle, version)
          values (${historicalPeriodId}, ${ownerUserId}, ${historicalDate}, ${historicalEnd},
            'MAD', 'America/Panama', ${historicalDate}, 'superseded', 2)`;
      });
      const backfill = await success(call("ega_money_create_expenses", {
        ...op(), occurredAt: `${historicalDate}T23:30:00-05:00`,
        purchases: [{ ...grocery, amountMinor: 120, itemLabel: "Historical purchase" }],
      })) as { expenses: { id: string; bookingDate: string }[] };
      expect(backfill.expenses).toMatchObject([{ bookingDate: historicalDate }]);
      expect(await sql`select period_id from public.personal_expenses where id = ${backfill.expenses[0].id}`)
        .toMatchObject([{ period_id: historicalPeriodId }]);
    } finally {
      await Promise.allSettled(closeClients.map((close) => close()));
      await sql.end();
    }
  }, 30_000);
});
