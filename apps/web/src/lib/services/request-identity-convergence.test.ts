import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

/**
 * These assertions pin the convergence this change relies on: the hot read
 * paths must resolve identity through the single request-scoped resolver rather
 * than their own `auth.getUser()` round trips. React's `cache()` is only
 * memoized inside a Next server request, so the dedupe itself is exercised at
 * runtime; here we guarantee the call sites cannot drift back out.
 */
describe("request-scoped identity convergence", () => {
  it("wraps the default request identity in a request-scoped cache", () => {
    const auth = read("src/lib/services/auth-service.ts");

    expect(auth).toMatch(/const getRequestUser = cache\(/);
    expect(auth).toMatch(/return getRequestUser\(\)/);
  });

  it("keeps the shell identity on the canonical resolver", () => {
    const shell = read("src/lib/workspace-shell.ts");

    expect(shell).toContain(
      'import { getCurrentUser } from "@/lib/services/auth-service"',
    );
    expect(shell).toMatch(/return await getCurrentUser\(\)/);
    expect(shell).not.toMatch(/\.auth\.getUser\(\)/);
  });

  it("removes direct auth.getUser round trips from the Today read services", () => {
    for (const file of [
      "src/lib/services/health-snapshot-service.ts",
      "src/lib/services/operator-service.ts",
      "src/lib/services/friction-service.ts",
    ]) {
      expect(read(file), file).not.toMatch(/\.auth\.getUser\(\)/);
    }
  });

  it("routes the remaining service-layer identity lookups through the verified helper", () => {
    for (const file of [
      "src/lib/services/timer-service.ts",
      "src/lib/services/task-service.ts",
      "src/lib/services/task-transition-service.ts",
      "src/lib/services/calendar-settings-service.ts",
      "src/lib/services/calendar-sync-service.ts",
      "src/lib/services/calendar-sync-engine.ts",
      "src/lib/services/task-dependency-service.ts",
      "src/lib/services/idea-note-service.ts",
      "src/app/(workspace)/review/_lib/review-page-model.ts",
    ]) {
      expect(read(file), file).not.toMatch(/\.auth\.getUser\(\)/);
    }
  });

  it("shares one cache entry between the no-argument and explicit-client paths", () => {
    const auth = read("src/lib/services/auth-service.ts");

    // `getRequestUser` must delegate through the client-keyed cache using the
    // request-memoized default client, so a layout `getCurrentUser()` call
    // and a service `getVerifiedUserId({ supabase })` call in the same
    // request hit the same entry instead of verifying twice.
    expect(auth).toMatch(
      /const getRequestUser = cache\(async \(\): Promise<User \| null> => \{\s*return getUserForClient\(await createClient\(\)\);/,
    );

    // Exactly one `.auth.getUser()` code call site in the module, and it
    // lives inside `getUserForClient`.
    const codeCallSites = auth.match(/\.auth\.getUser\(\)/g) ?? [];
    expect(codeCallSites).toHaveLength(1);
    const clientKeyedStart = auth.indexOf("const getUserForClient = cache(");
    const requestStart = auth.indexOf("const getRequestUser = cache(");
    expect(clientKeyedStart).toBeGreaterThan(-1);
    expect(requestStart).toBeGreaterThan(clientKeyedStart);
    expect(auth.slice(clientKeyedStart, requestStart)).toMatch(/\.auth\.getUser\(\)/);
    expect(auth.slice(requestStart)).not.toMatch(/\.auth\.getUser\(\)/);
  });

  it("keeps the verified-user helper fail-closed and client-keyed", () => {
    const auth = read("src/lib/services/auth-service.ts");

    expect(auth).toMatch(/const getUserForClient = cache\(/);
    expect(auth).toMatch(/return error \? null : data\.user/);
    expect(auth).toMatch(/export async function getVerifiedUserId\(/);
  });

  it("keeps the Supabase server client factories request-memoized", () => {
    // Wave 5 guard: createClient()/createMcpSettingsClient() must stay
    // React cache() factories (one client per request). Dropping cache()
    // would rebuild cookies()/headers()/createServerClient() at every one
    // of the ~100 service call sites and break the single-verification
    // convergence pinned above.
    const server = read("src/lib/supabase/server.ts");

    expect(server).toMatch(/export const createClient = cache\(/);
    expect(server).toMatch(/export const createMcpSettingsClient = cache\(/);
  });
});
