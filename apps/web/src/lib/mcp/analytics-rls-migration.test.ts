import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "..", "..", "drizzle/0123_mcp_analytics_rls.sql"),
  "utf8",
);
const journal = JSON.parse(
  readFileSync(resolve(process.cwd(), "..", "..", "drizzle/meta/_journal.json"), "utf8"),
) as { entries: Array<{ tag: string; when: number }> };

describe("0123_mcp_analytics_rls migration", () => {
  it("replaces the direct-user SELECT policy with exactly one owner-or-MCP SELECT policy", () => {
    expect(migration).toContain(
      'DROP POLICY IF EXISTS "task_status_events_direct_user_select" ON public.task_status_events;',
    );
    const createPolicies = migration.match(/CREATE POLICY/g) ?? [];
    expect(createPolicies).toHaveLength(1);
    expect(migration).toContain(
      `CREATE POLICY "task_status_events_owner_or_mcp_select" ON public.task_status_events FOR SELECT TO authenticated USING (owner_user_id = (SELECT auth.uid()) AND (((SELECT auth.jwt()) ->> 'client_id') IS NULL OR private.has_active_mcp_permission('tasks.read')));`,
    );
    // Append-only invariant: no write policies are introduced or implied.
    expect(migration).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL)/);
  });

  it("enforces owner isolation in the policy predicate and leaves areas untouched", () => {
    expect(migration).toContain("owner_user_id = (SELECT auth.uid())");
    const executable = migration
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    expect(executable).not.toContain("areas");
  });

  it("is journaled after 0122 with a strictly later timestamp", () => {
    const tags = journal.entries.map((entry) => entry.tag);
    const index = tags.indexOf("0123_mcp_analytics_rls");
    expect(index).toBeGreaterThan(0);
    expect(tags[index - 1]).toBe("0122_mcp_weekly_review_rls");
    const previous = journal.entries[index - 1];
    const current = journal.entries[index];
    expect(previous).toBeDefined();
    expect(current?.when).toBeGreaterThan(previous!.when);
  });
});
