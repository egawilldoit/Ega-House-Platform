import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

function readRepoFile(path: string) {
  return readFileSync(resolve(process.cwd(), "..", "..", path), "utf8");
}

const migration = readRepoFile("drizzle/0111_task_sessions_handoff_note.sql");
const schema = readRepoFile("src/db/schema.ts");
const databaseTypes = readRepoFile("apps/web/src/lib/supabase/database.types.ts");
const journal = JSON.parse(
  readRepoFile("drizzle/meta/_journal.json"),
) as { entries: Array<{ idx: number; tag: string; when: number }> };

describe("task_sessions.handoff_note migration", () => {
  it("uses the next reserved journal index and timestamp", () => {
    const entry = journal.entries.find(
      (item) => item.tag === "0111_task_sessions_handoff_note",
    );
    expect(entry).toEqual(
      expect.objectContaining({
        idx: 124,
        when: 1787880000074,
      }),
    );
    const previous = journal.entries.find(
      (item) => item.tag === "0110_calendar_atomic_mapping_settlement",
    )!;
    expect(entry!.when).toBeGreaterThan(previous.when);
  });

  it("is additive, nullable, idempotent and leaves RLS untouched", () => {
    expect(migration).toContain(
      'ADD COLUMN IF NOT EXISTS "handoff_note" text;',
    );
    const executableSql = migration
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    expect(executableSql).not.toMatch(/\bDEFAULT\b/i);
    expect(migration).not.toMatch(/DROP\s+(?:COLUMN|TABLE|POLICY|TRIGGER)/i);
    expect(migration).not.toMatch(/\bCREATE\s+POLICY\b/i);
    expect(migration).not.toMatch(/\bDROP\s+POLICY\b/i);
    expect(migration).not.toMatch(/\bCREATE\s+TABLE\b/i);
    expect(migration).not.toMatch(/\bINSERT\s+INTO\b/i);
    expect(migration).not.toMatch(/\bUPDATE\s+public\./i);
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i);
  });

  it("keeps the root drizzle schema and database types in sync", () => {
    expect(schema).toContain('handoffNote: text("handoff_note")');
    expect(databaseTypes).toContain("handoff_note: string | null");
    expect(databaseTypes).toContain("handoff_note?: string | null");
  });
});
