import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const root = resolve(process.cwd(), "..", "..");
const migration = readFileSync(
  resolve(root, "drizzle/0125_mcp_calendar_sync_fixes.sql"),
  "utf8",
);
const applied = readFileSync(
  resolve(root, "drizzle/0121_mcp_calendar_sync_rpcs.sql"),
  "utf8",
);
const journal = JSON.parse(
  readFileSync(resolve(root, "drizzle/meta/_journal.json"), "utf8"),
) as { entries: Array<{ idx: number; tag: string; when: number }> };

describe("0125_mcp_calendar_sync_fixes migration", () => {
  it("is a forward-only migration journaled after 0124", () => {
    const tags = journal.entries.map((entry) => entry.tag);
    const index = tags.indexOf("0125_mcp_calendar_sync_fixes");
    expect(index).toBeGreaterThan(0);
    expect(tags[index - 1]).toBe("0124_mcp_quick_notes_rls");
    const current = journal.entries[index];
    const previous = journal.entries[index - 1];
    expect(current?.idx).toBe(138);
    expect(current?.when).toBe(1787880000088);
    expect(current!.when).toBeGreaterThan(previous!.when);
  });

  it("does not rewrite the applied 0121 migration", () => {
    // The all-day delete bug must still be present in the applied file; the fix
    // ships exclusively in 0125.
    expect(applied).toContain(
      "NEW.scheduled_end_at IS NULL OR NEW.archived_at IS NOT NULL",
    );
    expect(applied).not.toContain("OLD.planned_for_date IS DISTINCT FROM NEW.planned_for_date");
  });

  it("replaces the update trigger without duplicating it and includes planned_for_date", () => {
    expect(migration.match(/DROP TRIGGER IF EXISTS enqueue_mcp_updated_task_calendar/g)).toHaveLength(1);
    expect(migration.match(/CREATE TRIGGER enqueue_mcp_updated_task_calendar/g)).toHaveLength(1);
    expect(migration).toContain(
      "OLD.planned_for_date IS DISTINCT FROM NEW.planned_for_date",
    );
  });

  it("uses the retry eligibility rule so all-day tasks upsert instead of delete", () => {
    expect(migration).toContain("CREATE OR REPLACE FUNCTION private.enqueue_mcp_updated_task_calendar()");
    expect(migration).toMatch(
      /NEW\.scheduled_start_at IS NOT NULL AND NEW\.scheduled_end_at > NEW\.scheduled_start_at\)\s*OR NEW\.planned_for_date IS NOT NULL/,
    );
    expect(migration).toContain("private.mcp_enqueue_calendar_task(NEW.id, should_delete)");
  });

  it("retries failed deletes from run-item evidence or a recorded event id", () => {
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.mcp_retry_calendar_sync");
    expect(migration).toContain("j.outcome = 'failed'");
    expect(migration).toContain("i.outcome = 'failed'");
    expect(migration).toContain("t.calendar_sync_status = 'failed'");
    expect(migration).toContain("m.status = 'active' OR t.calendar_event_id IS NOT NULL");
    // The enqueue fallback can name an event even when no active mapping/job exists.
    expect(migration).toContain("coalesce(previous_job.calendar_event_id, mapping.event_id, task_event)");
  });

  it("preserves public/private grants and never reintroduces anonymous access", () => {
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.mcp_retry_calendar_sync(uuid) FROM PUBLIC, anon;",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.mcp_retry_calendar_sync(uuid) TO authenticated;",
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION private.mcp_enqueue_calendar_task(uuid, boolean) FROM PUBLIC, anon, authenticated;",
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION private.enqueue_mcp_updated_task_calendar() FROM PUBLIC, anon, authenticated;",
    );
    expect(migration).not.toContain("GRANT EXECUTE ON FUNCTION private.");
  });
});
