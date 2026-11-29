import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { McpDatabase } from "@/lib/mcp/mcp-database.types";
import { getMcpRuntimeConfig, isMcpWritesActive } from "@/lib/mcp/config";
import { createClient } from "@/lib/supabase/server";

import { enableMoneyForMcpConnection } from "../_actions/mcp-connection-actions";

export async function McpConnections() {
  if (!isMcpWritesActive()) return null;
  const client = await createClient<McpDatabase>();
  const { data, error } = await client
    .from("mcp_authorization_grants")
    .select("id, client_name, approved_at, permission_profile")
    .eq("resource_uri", getMcpRuntimeConfig().resource)
    .eq("status", "active")
    .in("permission_profile", ["workspace_manager", "workspace_money_writer"])
    .order("approved_at", { ascending: false });

  if (!error && !data?.length) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>MCP connections</CardTitle>
        <CardDescription>
          Enable Money reads and writes on an existing Workspace connection, including recording
          or removing expenses, editing budgets and paying bills.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? <p role="alert">MCP connections could not be loaded.</p> : data?.map((grant) => (
          <div key={grant.id} className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-medium">{grant.client_name ?? "MCP client"}</p>
              {grant.approved_at && (
                <time dateTime={grant.approved_at}>{grant.approved_at.slice(0, 10)}</time>
              )}
            </div>
            {grant.permission_profile === "workspace_manager" ? (
              <form action={enableMoneyForMcpConnection}>
                <input type="hidden" name="grantId" value={grant.id} />
                <Button type="submit">Enable Money</Button>
              </form>
            ) : <p>Workspace and Money enabled</p>}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
