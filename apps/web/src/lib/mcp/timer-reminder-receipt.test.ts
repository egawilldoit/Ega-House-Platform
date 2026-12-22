import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createMcpAuthInfo } from "@/lib/mcp/auth-info";
import type { McpDatabase } from "@/lib/mcp/mcp-database.types";
import { canonicalMutationFingerprint } from "@/lib/mcp/mutation-idempotency";
import { getPermissionsForProfile } from "@/lib/mcp/permissions";
import { createMcpWriteToolHandlers } from "@/lib/mcp/write-tool-handlers";

const OPERATION_ID = "660e8400-e29b-41d4-a716-446655440000";
const TASK_ID = "550e8400-e29b-41d4-a716-446655440000";
const SESSION_ID = "770e8400-e29b-41d4-a716-446655440000";
const REMIND_AT = "2026-09-01T09:00:00.000Z";
const RESOURCE = "https://ega.example.com/api/mcp";

const principal = {
  ownerUserId: "11111111-1111-4111-8111-111111111111",
  oauthClientId: "hermes-client",
  grantId: "22222222-2222-4222-8222-222222222222",
  permissionProfile: "workspace_manager" as const,
  permissionsVersion: 1,
  permissions: getPermissionsForProfile("workspace_manager"),
};

const authInfo = createMcpAuthInfo("token", principal);

function handlerWithRecordedClaims() {
  const claims: Array<{ toolName: string; argsHash: string }> = [];
  const client = {
    rpc: async (_name: string, args: Record<string, unknown>) => {
      claims.push({
        toolName: String(args.p_tool_name),
        argsHash: String(args.p_args_hash),
      });
      return {
        data: [{
          claim_outcome: "CONFLICT",
          claim_token: null,
          existing_result: null,
        }],
        error: null,
      };
    },
  };
  const handlers = createMcpWriteToolHandlers(
    { createUserClient: () => client as unknown as SupabaseClient<McpDatabase> },
    true,
    RESOURCE,
  );
  return { handlers, claims };
}

function hashesFor(
  claims: readonly { toolName: string; argsHash: string }[],
  toolName: string,
): string[] {
  return claims.filter((claim) => claim.toolName === toolName).map((claim) => claim.argsHash);
}

describe("new timer and reminder fields in mutation fingerprints", () => {
  it("keeps the pre-change fingerprints when optional fields are omitted", async () => {
    const { handlers, claims } = handlerWithRecordedClaims();

    for (let index = 0; index < 2; index += 1) {
      await handlers.createTaskReminder(authInfo, {
        taskId: TASK_ID,
        remindAt: REMIND_AT,
        operationId: OPERATION_ID,
      });
      await handlers.startTimer(authInfo, {
        taskId: TASK_ID,
        operationId: OPERATION_ID,
      });
      await handlers.stopTimer(authInfo, {
        sessionId: SESSION_ID,
        operationId: OPERATION_ID,
      });
    }

    expect(hashesFor(claims, "ega_create_task_reminder")).toEqual([
      canonicalMutationFingerprint("ega_create_task_reminder", {
        taskId: TASK_ID,
        remindAt: REMIND_AT,
      }),
      canonicalMutationFingerprint("ega_create_task_reminder", {
        taskId: TASK_ID,
        remindAt: REMIND_AT,
      }),
    ]);
    expect(hashesFor(claims, "ega_start_timer")).toEqual([
      canonicalMutationFingerprint("ega_start_timer", { taskId: TASK_ID }),
      canonicalMutationFingerprint("ega_start_timer", { taskId: TASK_ID }),
    ]);
    expect(hashesFor(claims, "ega_stop_timer")).toEqual([
      canonicalMutationFingerprint("ega_stop_timer", { sessionId: SESSION_ID }),
      canonicalMutationFingerprint("ega_stop_timer", { sessionId: SESSION_ID }),
    ]);
  });

  it("binds deliveryMode, startedAt, and endedAt when each is supplied", async () => {
    const { handlers, claims } = handlerWithRecordedClaims();
    const startedAt = "2026-08-28T09:00:00.000Z";
    const endedAt = "2026-08-28T09:30:00.000Z";

    await handlers.createTaskReminder(authInfo, {
      taskId: TASK_ID,
      remindAt: REMIND_AT,
      deliveryMode: "push",
      operationId: OPERATION_ID,
    });
    await handlers.startTimer(authInfo, {
      taskId: TASK_ID,
      startedAt,
      operationId: OPERATION_ID,
    });
    await handlers.stopTimer(authInfo, {
      sessionId: SESSION_ID,
      endedAt,
      operationId: OPERATION_ID,
    });

    expect(hashesFor(claims, "ega_create_task_reminder")[0]).toBe(
      canonicalMutationFingerprint("ega_create_task_reminder", {
        taskId: TASK_ID,
        remindAt: REMIND_AT,
        deliveryMode: "push",
      }),
    );
    expect(hashesFor(claims, "ega_create_task_reminder")[0]).not.toBe(
      canonicalMutationFingerprint("ega_create_task_reminder", {
        taskId: TASK_ID,
        remindAt: REMIND_AT,
      }),
    );
    expect(hashesFor(claims, "ega_start_timer")[0]).toBe(
      canonicalMutationFingerprint("ega_start_timer", {
        taskId: TASK_ID,
        startedAt,
      }),
    );
    expect(hashesFor(claims, "ega_start_timer")[0]).not.toBe(
      canonicalMutationFingerprint("ega_start_timer", { taskId: TASK_ID }),
    );
    expect(hashesFor(claims, "ega_stop_timer")[0]).toBe(
      canonicalMutationFingerprint("ega_stop_timer", {
        sessionId: SESSION_ID,
        endedAt,
      }),
    );
    expect(hashesFor(claims, "ega_stop_timer")[0]).not.toBe(
      canonicalMutationFingerprint("ega_stop_timer", { sessionId: SESSION_ID }),
    );
  });
});
