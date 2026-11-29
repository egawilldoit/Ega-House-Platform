import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  isMcpWritesActive: vi.fn(),
  upgradeGrant: vi.fn(),
  admin: {},
}));

vi.mock("@/lib/mcp/config", () => ({
  getMcpRuntimeConfig: () => ({ resource: "https://ega.example/api/mcp" }),
  isMcpWritesActive: mocks.isMcpWritesActive,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getClaims: mocks.getClaims } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mocks.admin }));
vi.mock("@/lib/oauth/grant-admin", () => ({
  upgradeWorkspaceManagerGrant: mocks.upgradeGrant,
}));
vi.mock("./settings-feedback", () => ({
  redirectWithSettingsFeedback: (_tab: string, type: string) => {
    throw new Error(type);
  },
}));

import { enableMoneyForMcpConnection } from "./mcp-connection-actions";

const grantId = "4bace9d9-91c2-41fc-af7c-8e58c6b32ba1";

function approvalForm() {
  const form = new FormData();
  form.set("grantId", grantId);
  form.set("ownerUserId", "untrusted-owner");
  return form;
}

describe("enable Money for an existing MCP connection", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.isMcpWritesActive.mockReturnValue(true);
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: "verified-owner" } }, error: null });
    mocks.upgradeGrant.mockResolvedValue(true);
  });

  it("uses the verified browser owner and the configured MCP resource", async () => {
    await expect(enableMoneyForMcpConnection(approvalForm())).rejects.toThrow("success");
    expect(mocks.upgradeGrant).toHaveBeenCalledWith(mocks.admin, {
      ownerUserId: "verified-owner",
      grantId,
      resourceUri: "https://ega.example/api/mcp",
    });
  });

  it("refuses an MCP token even when it belongs to the owner", async () => {
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: "verified-owner", client_id: "oauth-client" } }, error: null,
    });
    await expect(enableMoneyForMcpConnection(approvalForm())).rejects.toThrow("error");
    expect(mocks.upgradeGrant).not.toHaveBeenCalled();
  });

  it("refuses approval while writes are disabled", async () => {
    mocks.isMcpWritesActive.mockReturnValue(false);
    await expect(enableMoneyForMcpConnection(approvalForm())).rejects.toThrow("error");
    expect(mocks.upgradeGrant).not.toHaveBeenCalled();
  });
});
