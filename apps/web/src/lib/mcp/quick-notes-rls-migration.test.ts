import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const migrationPath = resolve(process.cwd(), "..", "..", "drizzle/0124_mcp_quick_notes_rls.sql");
const journalPath = resolve(process.cwd(), "..", "..", "drizzle/meta/_journal.json");
const hardeningPath = resolve(
  process.cwd(),
  "..",
  "..",
  "drizzle/0056_mcp_remaining_tables_rls_hardening.sql",
);

function readMigration(): string {
  return readFileSync(migrationPath, "utf8");
}

describe("MCP Quick Notes RLS migration (0124)", () => {
  it("adds permission-scoped MCP policies on idea_notes for select, insert, and update", () => {
    const migration = readMigration();
    expect(migration).toContain("idea_notes_mcp_select");
    expect(migration).toContain("private.has_active_mcp_permission('tasks.read')");
    expect(migration).toContain("idea_notes_mcp_insert");
    expect(migration).toContain("private.has_active_mcp_permission('tasks.create')");
    expect(migration).toContain("idea_notes_mcp_update");
    expect(migration).toContain("private.has_active_mcp_permission('tasks.update')");
    expect(migration).toMatch(/owner_user_id = \(SELECT auth\.uid\(\)\)/g);
  });

  it("keeps DELETE direct-user-only (no MCP delete policy, direct policy preserved in 0056)", () => {
    const migration = readMigration();
    expect(migration).not.toMatch(/idea_notes_mcp_delete/);
    expect(migration).not.toMatch(/FOR DELETE[^;]*idea_notes/);
    const hardening = readFileSync(hardeningPath, "utf8");
    expect(hardening).toContain("idea_notes_direct_user_delete");
    expect(migration).not.toMatch(/DROP POLICY[^;]*idea_notes_direct_user/);
  });

  it("hardens inbox idempotency keys to direct-user-only and gates MCP access on tasks.create", () => {
    const migration = readMigration();
    expect(migration).toContain('DROP POLICY IF EXISTS "inbox_idempotency_keys_select_own"');
    expect(migration).toContain('DROP POLICY IF EXISTS "inbox_idempotency_keys_insert_own"');
    expect(migration).toContain('DROP POLICY IF EXISTS "inbox_idempotency_keys_delete_own"');
    expect(migration).toContain('"inbox_idempotency_keys_direct_user_select"');
    expect(migration).toContain('"inbox_idempotency_keys_direct_user_insert"');
    expect(migration).toContain('"inbox_idempotency_keys_direct_user_delete"');
    expect(migration).toContain("inbox_idempotency_keys_mcp_select");
    expect(migration).toContain("inbox_idempotency_keys_mcp_insert");
    expect(migration).not.toMatch(/inbox_idempotency_keys_mcp_delete/);
    expect(migration).toContain("private.has_active_mcp_permission('tasks.create')");
  });

  it("does not touch public.areas or public.task_status_events policies", () => {
    const migration = readMigration();
    expect(migration).not.toContain("public.areas");
    expect(migration).not.toContain("task_status_events");
  });

  it("is registered in the drizzle journal at idx 137 after 0123", () => {
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    const entry = journal.entries.find((e) => e.idx === 137);
    expect(entry?.tag).toBe("0124_mcp_quick_notes_rls");
    const previous = journal.entries.find((e) => e.idx === 136);
    expect(previous?.tag).toBe("0123_mcp_analytics_rls");
  });
});
