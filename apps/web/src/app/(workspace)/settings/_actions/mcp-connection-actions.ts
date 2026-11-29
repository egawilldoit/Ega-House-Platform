"use server";

import { z } from "zod-v4";

import { redirectWithSettingsFeedback } from "./settings-feedback";
import { getMcpRuntimeConfig, isMcpWritesActive } from "@/lib/mcp/config";
import { upgradeWorkspaceManagerGrant } from "@/lib/oauth/grant-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export async function enableMoneyForMcpConnection(formData: FormData) {
  const invalid = "Could not enable Money for this connection. Reload Settings and try again.";
  const grantId = z.uuid().safeParse(formData.get("grantId"));
  if (!grantId.success || !isMcpWritesActive()) {
    redirectWithSettingsFeedback("integrations", "error", invalid);
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub || claims.client_id != null) {
    redirectWithSettingsFeedback("integrations", "error", invalid);
  }

  let updated: boolean;
  try {
    updated = await upgradeWorkspaceManagerGrant(createAdminClient(), {
      ownerUserId: claims.sub,
      grantId: grantId.data,
      resourceUri: getMcpRuntimeConfig().resource,
    });
  } catch {
    redirectWithSettingsFeedback("integrations", "error", invalid);
  }
  if (!updated) redirectWithSettingsFeedback("integrations", "error", invalid);

  redirectWithSettingsFeedback(
    "integrations",
    "success",
    "Money is enabled for this MCP connection. Refresh the tools in your MCP client.",
  );
}
