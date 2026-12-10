import { describe, expect, it, vi } from "vitest";
import { createMcpAuthInfo } from "./auth-info";
import { createMcpWriteToolHandlers } from "./write-tool-handlers";
import { createMcpReadToolHandlers } from "./read-tool-handlers";
import { createMcpE2eStore, createFakeSupabaseClient } from "./mcp-e2e-mocks";
import { filterToolsByPermissions } from "./tool-discovery";
const auth = (write: boolean) =>
  createMcpAuthInfo("token", {
    ownerUserId: "owner",
    oauthClientId: "client",
    grantId: "grant",
    permissionProfile: write ? "task_manager" : "read_only",
    permissionsVersion: 1,
    permissions: write ? ["tasks.read", "tasks.update"] : ["tasks.read"],
  });
describe("Calendar MCP boundaries", () => {
  it("advertises reads to readers and gates retry on writes and tasks.update", () => {
    expect(filterToolsByPermissions(["tasks.read"], true)).toEqual(
      expect.arrayContaining(["ega_get_calendar_sync_status", "ega_preview_task_reschedule"]),
    );
    expect(filterToolsByPermissions(["tasks.read"], true)).not.toContain("ega_retry_calendar_sync");
    expect(filterToolsByPermissions(["tasks.update"], false)).not.toContain(
      "ega_retry_calendar_sync",
    );
  });
  it("denies read-only retry before obtaining a database client", async () => {
    const handlers = createMcpWriteToolHandlers(
      {
        createUserClient: () => {
          throw new Error("must not access DB");
        },
      },
      true,
    );
    const result = await handlers.retryCalendarSync(auth(false), {
      operationId: "11111111-1111-4111-8111-111111111111",
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "PERMISSION_DENIED" },
    });
  });
  it("replays successful retry operation without a second RPC", async () => {
    const store = createMcpE2eStore();
    const client = createFakeSupabaseClient(store, "token");
    const rpc = client.rpc.bind(client);
    Object.defineProperty(client, "rpc", {
      value: (name: string, args: Record<string, unknown>) => {
        if (name === "mcp_retry_calendar_sync") {
          store.rpcCalls.push({ fn: name, args });
          return Promise.resolve({
            data: {
              ok: true,
              queued: [
                {
                  queued: true,
                  taskId: "task",
                  eventId: "canonical",
                  generation: 3,
                  operation: "upsert",
                },
              ],
            },
            error: null,
          });
        }
        return rpc(name as never, args as never);
      },
    });
    const handlers = createMcpWriteToolHandlers({ createUserClient: () => client }, true);
    const input = { operationId: "11111111-1111-4111-8111-111111111111", taskId: "task" };
    const first = await handlers.retryCalendarSync(auth(true), input);
    const second = await handlers.retryCalendarSync(auth(true), input);
    expect(first.isError).toBeUndefined();
    expect(second.structuredContent).toEqual(first.structuredContent);
    expect(store.rpcCalls.filter((c) => c.fn === "mcp_retry_calendar_sync")).toHaveLength(1);
  });
  it("reads sanitized status without credential-table access", async () => {
    const store = createMcpE2eStore();
    const client = createFakeSupabaseClient(store, "token");
    const handlers = createMcpReadToolHandlers({
      createUserClient: () => client,
      listProjects: vi.fn(),
      listGoals: vi.fn(),
      listTasks: vi.fn(),
    });
    const result = await handlers.getCalendarSyncStatus(auth(false), {});
    expect(result.structuredContent).toMatchObject({
      ok: true,
      connection: { connected: false },
      tasks: [],
    });
    expect(store.mutations).toHaveLength(0);
    expect(store.rpcCalls[0].fn).toBe("mcp_get_calendar_sync_status");
    expect(JSON.stringify(result)).not.toMatch(/access_token|refresh_token|encrypted/);
  });
});
