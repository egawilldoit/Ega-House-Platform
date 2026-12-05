import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Performance regression guard (Wave 5): repositories must select explicit
 * column lists, never `select("*")`. Wildcard selects over-fetch every column
 * (including tokens/secrets on connection-shaped rows) and silently drift
 * query costs; Wave 1 replaced all 33 sites with per-table constants.
 */
test("data-access src never calls select(\"*\")", () => {
  const srcDir = fileURLToPath(new URL("../src", import.meta.url));
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".ts")) files.push(path);
    }
  };
  walk(srcDir);
  assert.ok(files.length > 0, "expected data-access sources to scan");

  const offenders = files.filter((file) =>
    /\.select\(\s*["'`]\*["'`]\s*\)/.test(readFileSync(file, "utf8")),
  );
  assert.deepEqual(offenders, []);
});
