import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { readLocalEnvironment } from "./local-env.cjs";

const env = readLocalEnvironment();
const origin = env.E2E_AUTH_BASE_URL;
const sql = postgres(env.DATABASE_URL, { max: 1 });
try {
  const marker = await sql`SELECT id FROM e2e_private.run`;
  assert.deepEqual(marker.map(row => row.id), [env.E2E_RUN_ID], "Disposable database identity mismatch");
} finally {
  await sql.end({ timeout: 5 });
}

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const owners = [];

async function createOwner(label) {
  const credentials = {
    email: `${env.E2E_RUN_ID}-${label}-${randomBytes(6).toString("hex")}@example.test`,
    password: randomBytes(24).toString("base64url"),
  };
  const provisioned = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
  assert.ok(provisioned.data.user, "Unable to provision disposable owner");
  const id = provisioned.data.user.id;
  owners.push(id);
  const cookies = new Map();
  const client = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => Array.from(cookies, ([name, value]) => ({ name, value })),
      setAll: (updates) => {
        for (const { name, value } of updates) cookies.set(name, value);
      },
    },
  });
  const { data, error } = await client.auth.signInWithPassword(credentials);
  assert.ok(!error && data.session, "Unable to sign in as disposable owner");
  return {
    id,
    client,
    cookie: Array.from(cookies, ([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; "),
  };
}

function request(path, headers = {}, method = "GET") {
  return fetch(origin + path, { method, headers, redirect: "manual", signal: AbortSignal.timeout(15000) });
}
const existing = await request("/").then(() => true, () => false);
assert.ok(!existing, "Disposable web origin already has a listener");
const server = spawn(process.execPath, [".output/server/index.mjs"], {
  cwd: fileURLToPath(new URL("../../apps/web/", import.meta.url)),
  stdio: "inherit",
  env: { ...process.env, ...env, HOST: "127.0.0.1", PORT: new URL(origin).port, CRON_SECRET: randomBytes(24).toString("base64url") },
});

try {
  let ready = false;
  for (let attempt = 0; attempt < 40 && !ready; attempt += 1) {
    assert.equal(server.exitCode, null, "Web server stopped before becoming ready");
    ready = await fetch(origin, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false);
    if (!ready) await delay(500);
  }
  assert.ok(ready, "Web server did not become ready");

  for (const [path, copy] of [
    ["/", "Turn intention into execution."],
    ["/login", "Sign in to continue"],
    ["/signup", "Create your secure workspace"],
  ]) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    const html = await response.text();
    assert.ok(html.includes(copy), `${path} is missing its expected content`);
    if (path === "/") {
      const stylesheet = html.match(/href="([^"]+\.css)"/)?.[1];
      assert.ok(stylesheet?.startsWith("/"), "Homepage is missing its bundled stylesheet");
      const css = await request(stylesheet);
      assert.equal(css.status, 200);
      assert.match(css.headers.get("content-type"), /text\/css/);
    }
  }

  for (const path of ["/goals", "/tasks", "/timer", "/review"]) {
    const response = await request(path, { "x-forwarded-host": "www.egawilldoit.online" });
    assert.equal(response.status, 307, path);
    const location = new URL(response.headers.get("location"));
    assert.equal(location.origin + location.pathname, "https://www.egawilldoit.online/login");
    assert.equal(location.searchParams.get("next"), "https://www.egawilldoit.online" + path);
  }

  const preflight = await request("/.well-known/oauth-protected-resource", {}, "OPTIONS");
  assert.equal(preflight.status, 204, "MCP discovery preflight");
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");

  const cron = await request("/api/cron/calendar-sync", {}, "POST");
  assert.equal(cron.status, 401, "Cron rejects requests without the secret");

  const exported = await request("/timer/export");
  assert.equal(exported.status, 401);
  assert.deepEqual(await exported.json(), { error: "Unauthorized." });

  const ownerA = await createOwner("a");
  const ownerB = await createOwner("b");
  const day = new Date().toISOString().slice(0, 10);
  for (const [owner, merchant] of [[ownerA, "Disposable owner A"], [ownerB, "Disposable owner B"]]) {
    const { error } = await owner.client.from("personal_expenses").insert({
      owner_user_id: owner.id,
      amount_minor: 1250,
      currency: "MAD",
      category: "coffee",
      merchant,
      need_vs_want: "want",
      occurred_at: day + "T12:00:00Z",
      idempotency_key: randomBytes(16).toString("hex"),
      create_fingerprint: randomBytes(32).toString("hex"),
    });
    assert.ok(!error, `Unable to write disposable expense (${error?.code ?? "unknown"})`);
  }
  const tasks = await request("/tasks", { cookie: ownerA.cookie });
  assert.equal(tasks.status, 200, "Authenticated workspace");
  assert.match(await tasks.text(), /Tasks/);
  for (const [owner, expected, other] of [
    [ownerA, "Disposable owner A", "Disposable owner B"],
    [ownerB, "Disposable owner B", "Disposable owner A"],
  ]) {
    const csv = await request(`/money/export?from=${day}&to=${day}`, { cookie: owner.cookie });
    assert.equal(csv.status, 200, "Authenticated expense export");
    assert.match(csv.headers.get("content-type"), /text\/csv/);
    const content = await csv.text();
    assert.ok(content.includes(expected), "Expense export is missing the signed-in owner's data");
    assert.ok(!content.includes(other), "Expense export includes a different owner's data");
  }

  console.log("Web HTTP smoke passed for public routes, auth, and isolated expense exports");
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    server.kill("SIGTERM");
    await once(server, "exit");
  }
  for (const id of owners) {
    const { error } = await admin.auth.admin.deleteUser(id);
    assert.ok(!error, "Unable to remove disposable owner");
  }
}
