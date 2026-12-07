#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';

// ESM modules have no `require`; create one rooted at this script so
// workspace package specifiers resolve through the workspace root node_modules.
const require = createRequire(import.meta.url);

const root = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
const cwd = process.cwd();

let failures = 0;
function assert(condition, message) {
  if (!condition) {
    failures += 1;
    console.error(`FAIL: ${message}`);
  } else {
    console.log(`ok   - ${message}`);
  }
}

function readJson(relative) {
  return JSON.parse(fs.readFileSync(path.join(cwd, relative), 'utf8'));
}

/**
 * Workspace expectations. `dependencies` is asserted by exact-object
 * equality (these packages are owned by the migration and drift must be
 * deliberate); `entry` is the package export entry asserted by the
 * installed-resolution proof (null = no resolution proof).
 */
const WORKSPACES = [
  {
    dir: 'packages/domain',
    name: '@ega/domain',
    version: '0.1.0',
    dependencies: {},
    entry: './src/index.ts',
  },
  {
    dir: 'packages/contracts',
    name: '@ega/contracts',
    version: '0.1.0',
    dependencies: { '@ega/domain': '0.1.0' },
    entry: './src/index.ts',
  },
  {
    dir: 'packages/application',
    name: '@ega/application',
    version: '0.1.0',
    // Task 5 (Hono tasks/today cutover): the application read models now
    // produce the shared @ega/contracts mobile payloads directly.
    dependencies: { '@ega/contracts': '0.1.0', '@ega/domain': '0.1.0' },
    entry: './src/index.ts',
  },
  {
    dir: 'packages/data-access',
    name: '@ega/data-access',
    version: '0.1.0',
    dependencies: { '@ega/application': '0.1.0', '@supabase/supabase-js': '^2.103.0', 'google-auth-library': '^9.15.0' },
    entry: './src/index.ts',
  },
  {
    dir: 'packages/api-client',
    name: '@ega/api-client',
    version: '0.1.0',
    dependencies: { '@ega/contracts': '0.1.0' },
    entry: './src/index.ts',
  },
  {
    dir: 'apps/server',
    name: '@ega/server',
    version: '0.1.0',
    entry: './src/exports.ts',
    dependencies: {
      '@ega/application': '0.1.0',
      '@ega/contracts': '0.1.0',
      '@ega/data-access': '0.1.0',
      '@ega/domain': '0.1.0',
      '@hono/node-server': '^2.0.11',
      '@supabase/postgrest-js': '^2.105.4',
      '@supabase/supabase-js': '^2.103.0',
      hono: '^4',
    },
  },
];

// ---------------------------------------------------------------------------
// 1. Root lockfile authority
// ---------------------------------------------------------------------------
console.log('\n[1] root lockfile authority');
assert(fs.existsSync('package-lock.json'), 'root package-lock.json exists');
const nestedLocks = execFileSync('git', ['ls-files', 'apps/*/package-lock.json', 'packages/*/package-lock.json'], {
  encoding: 'utf8',
})
  .split(/\r?\n/)
  .filter(Boolean);
assert(nestedLocks.length === 0, `no nested workspace lockfiles tracked (${nestedLocks.length} found)`);
assert(fs.existsSync('scripts/ega-runner/package-lock.json'), 'standalone runner lockfile remains tracked');

// ---------------------------------------------------------------------------
// 2. Root workspaces + shared dependencies
// ---------------------------------------------------------------------------
console.log('\n[2] root workspace declaration');
assert(
  JSON.stringify(root.workspaces) === JSON.stringify(['apps/*', 'packages/*']),
  'root workspaces is exactly ["apps/*", "packages/*"]'
);
const sharedWorkspaceDeps = [
  '@ega/contracts',
  '@ega/domain',
  '@ega/application',
  '@ega/data-access',
  '@ega/api-client',
  '@ega/server',
];
for (const dep of sharedWorkspaceDeps) {
  assert(root.dependencies?.[dep] === '0.1.0', `root shares ${dep}@0.1.0`);
}

// ---------------------------------------------------------------------------
// 3. Framework pins
// ---------------------------------------------------------------------------
console.log('\n[3] framework pins');
const web = readJson('apps/web/package.json');
assert(web.dependencies?.next === '16.4.6', 'Next API compatibility pin 16.4.6');
assert(web.dependencies?.react === web.dependencies?.['react-dom'], 'web React and ReactDOM pins match');
assert(web.dependencies?.react === web.dependencies?.['react-server-dom-webpack'], 'web React and React Server Components pins match');
assert(web.scripts?.build === 'vp build' && web.scripts?.dev === 'vp dev', 'web uses Vite+ for development and production builds');
assert(lock.packages?.['apps/mobile']?.name === '@ega/mobile', 'lock owns apps/mobile (@ega/mobile)');
assert(
  Object.keys(lock.packages).every((entry) => !/(^|\/)node_modules\/(?:@playwright\/test|playwright(?:-core)?)$/.test(entry)),
  'retired browser runner absent from the lockfile'
);

// ---------------------------------------------------------------------------
// 4. Per-workspace identity + dependency expectations
// ---------------------------------------------------------------------------
console.log('\n[4] workspace identities and dependency expectations');
for (const spec of WORKSPACES) {
  const manifest = readJson(`${spec.dir}/package.json`);
  assert(manifest.name === spec.name && manifest.version === spec.version, `${spec.dir} identity ${spec.name}@${spec.version}`);
  assert(
    JSON.stringify(manifest.dependencies || {}) === JSON.stringify(spec.dependencies),
    `${spec.dir} dependencies exactly ${JSON.stringify(spec.dependencies)}`
  );
}

// ---------------------------------------------------------------------------
// 5. Manifest ↔ lock edges
// ---------------------------------------------------------------------------
console.log('\n[5] manifest ↔ lock edges');
for (const spec of WORKSPACES) {
  const lockEntry = lock.packages?.[spec.dir];
  assert(lockEntry?.name === spec.name, `lock owns ${spec.dir} (${spec.name})`);
  assert(lockEntry?.version === spec.version, `lock records ${spec.dir} version ${spec.version}`);
  for (const dep of Object.keys(spec.dependencies)) {
    assert(lockEntry?.dependencies?.[dep] === spec.dependencies[dep], `lock records ${spec.dir} -> ${dep} edge`);
  }
}
for (const framework of ['next', 'react', 'react-dom']) {
  assert(lock.packages?.['apps/web']?.dependencies?.[framework] === web.dependencies[framework], `lock records web ${framework} pin`);
}
assert(lock.packages?.['']?.devDependencies?.['vite-plus'] === root.devDependencies['vite-plus'], 'lock records root Vite+ pin');

// ---------------------------------------------------------------------------
// 6. Installed-resolution proofs (requires `npm ci`)
// ---------------------------------------------------------------------------
console.log('\n[6] installed resolution');
for (const spec of WORKSPACES) {
  if (!spec.entry) continue;
  try {
    const resolved = require.resolve(spec.name);
    assert(
      resolved.endsWith(path.join(spec.dir, spec.entry)),
      `${spec.name} resolves to workspace source (${resolved.replace(cwd + '/', '')})`
    );
  } catch (error) {
    assert(false, `${spec.name} resolution failed: ${error.message}`);
  }
}

for (const framework of ['next', 'react', 'react-dom']) {
  const installed = require(`${framework}/package.json`).version;
  assert(installed === web.dependencies[framework], `root resolves ${framework} ${installed}`);
}

console.log('\n' + (failures === 0 ? 'workspace-proofs: ALL CHECKS PASSED' : `workspace-proofs: ${failures} CHECK(S) FAILED`));
process.exit(failures === 0 ? 0 : 1);
