import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, "..");
const generatedEntrypoint = path.join(serverRoot, "index.js");
const shimEntrypoint = path.join(serverRoot, "server.js");
const hijackableEntrypoints = [
  path.join(serverRoot, "index.ts"),
  path.join(serverRoot, "src", "index.ts"),
  path.join(serverRoot, "src", "app.ts"),
];
// Same detection contract as vercel/packages/hono/src/build.ts.
const HONO_ENTRYPOINT_PATTERN = /(?:from|require|import)\s*(?:\(\s*)?["']hono["']/;
const RECOGNIZED_BASES = ["app", "index", "server", "src/app", "src/index", "src/server"];
const RECOGNIZED_EXTENSIONS = ["js", "cjs", "mjs", "ts", "cts", "mts"];
const configPath = path.join(serverRoot, "vercel.json");

function recognizedEntrypoints(): string[] {
  return RECOGNIZED_BASES.flatMap((base) =>
    RECOGNIZED_EXTENSIONS.map((extension) => path.join(serverRoot, `${base}.${extension}`)),
  ).filter((file) => fs.existsSync(file));
}
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";

const SUPABASE_PLACEHOLDER_URL = "https://example.supabase.co";
const SUPABASE_PLACEHOLDER_KEY = "sb_publishable_bundle_proof_placeholder";

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test("Vercel production build emits a self-contained JavaScript entrypoint", async () => {
  const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), "ega-server-vercel-bundle-"));
  const isolatedEntrypoint = path.join(isolatedDir, "index.js");
  const previousUrl = process.env.SUPABASE_URL;
  const previousAnon = process.env.SUPABASE_ANON_KEY;

  try {
    for (const hijackable of hijackableEntrypoints) {
      assert.equal(
        fs.existsSync(hijackable),
        false,
        `${path.relative(serverRoot, hijackable)} must not exist: the Hono preset would compile it instead of the self-contained bundle`,
      );
    }
    fs.rmSync(generatedEntrypoint, { force: true });

    await execFileAsync(npmCommand, ["run", "build:vercel"], {
      cwd: serverRoot,
      env: process.env,
    });

    assert.equal(
      fs.existsSync(generatedEntrypoint),
      true,
      "apps/server/index.js must be generated before Vercel traces the Hono entrypoint",
    );

    const bundle = fs.readFileSync(generatedEntrypoint, "utf8");
    assert.doesNotMatch(
      bundle,
      /(?:from\s+|import\s*\()["']@ega\//,
      "the production bundle must not retain runtime imports of internal @ega workspaces",
    );

    const bundleBytes = Buffer.byteLength(bundle, "utf8");
    assert.ok(
      bundleBytes < 750_000,
      `apps/server production bundle exceeded 750 KB budget (${bundleBytes} bytes)`,
    );
    assert.doesNotMatch(
      bundle,
      /RealtimeClient|StorageClient|GoTrueClient/,
      "the production server bundle must stay on lightweight PostgREST + direct Auth fetch without bundling full Supabase SDK subsystems",
    );

    fs.writeFileSync(path.join(isolatedDir, "package.json"), JSON.stringify({ type: "module" }));
    fs.copyFileSync(generatedEntrypoint, isolatedEntrypoint);
    assert.equal(
      fs.existsSync(path.join(isolatedDir, "node_modules")),
      false,
      "the isolated runtime proof must have zero node_modules",
    );

    const matchingEntrypoints = recognizedEntrypoints().filter((file) =>
      HONO_ENTRYPOINT_PATTERN.test(fs.readFileSync(file, "utf8")),
    );
    assert.deepEqual(
      matchingEntrypoints,
      [shimEntrypoint],
      "Vercel's Hono preset must detect only the shim that delegates to the self-contained bundle",
    );
    assert.match(fs.readFileSync(shimEntrypoint, "utf8"), /export \{ default \} from "\.\/index\.js"/);
    process.env.SUPABASE_URL = SUPABASE_PLACEHOLDER_URL;
    process.env.SUPABASE_ANON_KEY = SUPABASE_PLACEHOLDER_KEY;

    const deployedModule = await import(
      `${pathToFileURL(isolatedEntrypoint).href}?t=${Date.now()}`
    );
    const app = deployedModule.default;

    assert.ok(app);
    assert.equal(typeof app.fetch, "function");

    const response = await app.fetch(new Request("http://bundle.test/health"));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok" });
  } finally {
    restoreEnv("SUPABASE_URL", previousUrl);
    restoreEnv("SUPABASE_ANON_KEY", previousAnon);
    fs.rmSync(generatedEntrypoint, { force: true });
    fs.rmSync(isolatedDir, { recursive: true, force: true });
  }
});

test("Vercel config runs the production bundle step before Hono entrypoint detection", () => {
  const config = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
    buildCommand?: string;
  };

  assert.equal(config.buildCommand, "npm run build:vercel");
});
