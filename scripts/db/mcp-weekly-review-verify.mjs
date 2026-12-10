#!/usr/bin/env node
// Destructive proof: only use a fresh disposable database with --url.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
const log = (section, message) => console.log(`[${section}] ${message}`);
const url = process.argv[process.argv.indexOf('--url') + 1];
if (!process.argv.includes('--url') || !url) throw new Error('A disposable --url is required');
async function applySupabaseShim(sql) {
  await sql.unsafe(`
    DO $shim$
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
        CREATE ROLE supabase_auth_admin NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN;
      END IF;
    END
    $shim$;
  `);
  await sql.unsafe(`CREATE SCHEMA IF NOT EXISTS auth;`);
  await sql.unsafe(`GRANT USAGE ON SCHEMA public TO anon, authenticated, supabase_auth_admin;`);
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS auth.users (
      id uuid PRIMARY KEY,
      email text NOT NULL
    );
  `);
  // Migration 0043 requires exactly one reconciliation owner row to exist.
  await sql.unsafe(`
    INSERT INTO auth.users (id, email)
    VALUES ('11111111-1111-4111-8111-111111111111'::uuid, 'ab.mortaki@gmail.com')
    ON CONFLICT (id) DO NOTHING;
  `);
  // GUC-backed auth stubs so the proof can act as an authenticated MCP session:
  // each proof transaction sets request.jwt.claim.sub / request.jwt.claims with
  // set_config(..., is_local => true) instead of ALTER FUNCTION stubs.
  await sql.unsafe(`
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE AS $fn$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
    $fn$;
  `);
  await sql.unsafe(`
    CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
    LANGUAGE sql STABLE AS $fn$
      SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
    $fn$;
  `);
  // Migrations 0035+ alter automation.implementation_runs additively and
  // document that its base table predates the journal ("already exist in
  // production via manual/supabase setup"). The proof harness stands in the
  // Runner's documented base columns so those additive migrations and their
  // indexes still apply end-to-end.
  await sql.unsafe(`CREATE SCHEMA IF NOT EXISTS automation;`);
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS automation.implementation_runs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id varchar(64),
      linear_issue_id varchar(64),
      linear_issue_identifier varchar(64),
      linear_issue_url text,
      attempt_number integer NOT NULL DEFAULT 1,
      status varchar(48) NOT NULL DEFAULT 'queued',
      claimed_by varchar(64),
      heartbeat_at timestamptz,
      lease_expires_at timestamptz,
      started_at timestamptz DEFAULT now(),
      updated_at timestamptz DEFAULT now(),
      finished_at timestamptz,
      failure_code varchar(64),
      pr_number bigint,
      created_at timestamptz DEFAULT now()
    );
  `);
  log("SHIM", "Supabase compatibility objects ready");
}

async function resetDatabase(sql) {
  await sql.unsafe(`DROP SCHEMA IF EXISTS private CASCADE; DROP SCHEMA IF EXISTS public CASCADE;`);
  await sql.unsafe(`DROP SCHEMA IF EXISTS auth CASCADE;`);
  await sql.unsafe(`DROP SCHEMA IF EXISTS automation CASCADE;`);
  await sql.unsafe(`CREATE SCHEMA public;`);
  log("RESET", "Database schemas dropped and recreated");
}


const sql = postgres(url, { max: 4, onnotice: () => {} });
const owner = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
async function asOwner(fn, client = 'weekly-reader') {
  return sql.begin(async tx => {
    const claims = { sub: owner, aud: 'https://ega.example.com/api/mcp', ...(client ? { client_id: client } : {}) };
    await tx`select set_config('request.jwt.claim.sub', ${owner}, true), set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`;
    await tx.unsafe('SET LOCAL ROLE authenticated');
    return fn(tx);
  });
}
try {
  await resetDatabase(sql);
  await applySupabaseShim(sql);
  const journal = JSON.parse(await readFile(new URL('../../drizzle/meta/_journal.json', import.meta.url), 'utf8'));
  for (const {tag} of journal.entries) {
    const source = await readFile(new URL(`../../drizzle/${tag}.sql`, import.meta.url), 'utf8');
    for (const statement of source.split('--> statement-breakpoint').filter(s => s.trim())) await sql.unsafe(statement);
  }
  await sql.unsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON public.week_reviews TO authenticated; GRANT SELECT ON public.areas TO authenticated');
  for (const [client, profile, permissions] of [
    ['weekly-reader', 'read_only', ['projects.read', 'goals.read', 'tasks.read', 'today.read', 'timer.read']],
    ['weekly-writer', 'task_manager', ['projects.read', 'goals.read', 'tasks.read', 'tasks.create', 'tasks.update', 'today.read', 'timer.read']],
    ['area-reader', 'read_only', ['projects.read', 'goals.read', 'tasks.read', 'today.read', 'timer.read']],
    ['timer-only', 'personal_operations', ['today.read', 'timer.read', 'personal_ops.read']],
  ]) {
    await sql`insert into public.mcp_authorization_grants (owner_user_id, oauth_client_id, resource_uri, status, permission_profile, permissions, permissions_version)
      values (${owner}, ${client}, 'https://ega.example.com/api/mcp', 'active', ${profile}, ${sql.json(permissions)}, 1)`;
  }
  await sql`insert into public.week_reviews (owner_user_id, week_start, week_end, summary) values
    (${owner}, '2026-08-24', '2026-08-30', 'Owner review'), (${other}, '2026-08-24', '2026-08-30', 'Other review')`;
  await sql`insert into public.areas (owner_user_id, name) values (${owner}, 'Owner area'), (${other}, 'Other area')`;
  assert.equal((await asOwner(tx => tx`select * from public.week_reviews`)).length, 1);
  assert.equal((await asOwner(tx => tx`select * from public.week_reviews`, 'timer-only')).length, 0);
  for (const client of ['weekly-reader', 'area-reader']) assert.equal((await asOwner(tx => tx`select * from public.areas`, client)).length, 1);
  assert.equal((await asOwner(tx => tx`select * from public.areas`, 'timer-only')).length, 0);
  await assert.rejects(asOwner(tx => tx`insert into public.week_reviews (owner_user_id, week_start, week_end, summary) values (${owner}, '2026-08-31', '2026-09-06', 'Denied')`), e => e.code === '42501');
  assert.equal((await asOwner(tx => tx`update public.week_reviews set summary = 'Denied' returning id`)).length, 0);
  await asOwner(tx => tx`insert into public.week_reviews (owner_user_id, week_start, week_end, summary) values (${owner}, '2026-08-31', '2026-09-06', 'Created') on conflict (owner_user_id, week_start) do update set summary = excluded.summary`, 'weekly-writer');
  assert.equal((await asOwner(tx => tx`update public.week_reviews set summary = 'Updated' where week_start = '2026-08-31' returning summary`, 'weekly-writer'))[0].summary, 'Updated');
  assert.equal((await asOwner(tx => tx`update public.week_reviews set summary = 'Cross owner' where owner_user_id = ${other} returning id`, 'weekly-writer')).length, 0);
  await assert.rejects(asOwner(tx => tx`insert into public.week_reviews (owner_user_id, week_start, week_end, summary) values (${other}, '2026-08-31', '2026-09-06', 'Cross owner')`, 'weekly-writer'), e => e.code === '42501');
  assert.equal((await asOwner(tx => tx`delete from public.week_reviews returning id`, 'weekly-writer')).length, 0);
  assert.equal((await asOwner(tx => tx`delete from public.week_reviews where week_start = '2026-08-31' returning id`, null)).length, 1);
  await sql`update public.mcp_authorization_grants set status = 'revoked' where oauth_client_id = 'weekly-reader'`;
  assert.equal((await asOwner(tx => tx`select * from public.week_reviews`)).length, 0);
  console.log('PASS: weekly review MCP read, insert/update, delete denial, area visibility, cross-owner isolation and revoked grants');
} finally { await sql.end(); }
