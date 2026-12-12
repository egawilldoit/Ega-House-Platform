#!/usr/bin/env node
// Destructive proof: only use a fresh disposable database with --url.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
const task = '44444444-4444-4444-8444-444444444444';
const project = '55555555-5555-4555-8555-555555555555';
async function asOwner(fn, client = 'calendar-proof') {
  return sql.begin(async tx => {
    await tx`select set_config('request.jwt.claim.sub', ${owner}, true), set_config('request.jwt.claims', ${JSON.stringify({ sub: owner, client_id: client, aud: "https://ega.example.com/api/mcp" })}, true)`;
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
  await sql.unsafe('GRANT SELECT, UPDATE ON public.tasks TO authenticated; GRANT SELECT ON public.calendar_integration_settings TO authenticated');
  await sql`insert into public.mcp_authorization_grants (owner_user_id, oauth_client_id, resource_uri, status, permission_profile, permissions, permissions_version) values (${owner}, 'calendar-proof', 'https://ega.example.com/api/mcp', 'active', 'task_manager', '["projects.read", "goals.read", "tasks.read", "tasks.create", "tasks.update", "today.read", "timer.read"]', 1), (${owner}, 'calendar-reader', 'https://ega.example.com/api/mcp', 'active', 'read_only', '["projects.read", "goals.read", "tasks.read", "today.read", "timer.read"]', 1)`;
  await sql`insert into public.projects (id, owner_user_id, name, slug) values (${project}, ${owner}, 'Calendar proof', 'calendar-proof')`;
  await sql`insert into public.tasks (id, owner_user_id, project_id, title, scheduled_start_at, scheduled_end_at, calendar_sync_enabled) values (${task}, ${owner}, ${project}, 'Calendar task', '2026-12-10T10:00Z', '2026-12-10T11:00Z', true)`;
  await sql`insert into public.calendar_integration_settings (owner_user_id, provider, google_account_subject, google_account_email, calendar_id, connected_at, access_token_encrypted, refresh_token_encrypted) values (${owner}, 'google', 'subject-proof', 'proof@example.com', 'primary', now(), 'SECRET_ACCESS', 'SECRET_REFRESH')`;
  await sql`insert into public.calendar_event_mappings (owner_user_id, task_id, destination_key, calendar_id, event_id, generation, metadata_verified, last_synced_at) values (${owner}, ${task}, 'subject-proof|primary', 'primary', 'canonical-event', 3, true, now())`;
  let status = await asOwner(async tx => (await tx`select public.mcp_get_calendar_sync_status(${task}) AS value`)[0].value);
  assert.equal(status.tasks[0].linkedEventId, 'canonical-event');
  assert.equal(status.tasks[0].syncStatus, 'synced');
  assert.equal(status.tasks[0].failureReason, null);
  const healthyFailures = await asOwner(async tx => (await tx`select public.mcp_get_calendar_sync_status(NULL, true) AS value`)[0].value);
  assert.equal(healthyFailures.tasks.length, 0);
  assert.equal(JSON.stringify(status).includes('SECRET'), false);
  assert.equal((await asOwner(tx => tx`select * from public.calendar_integration_settings`)).length, 0);
  await assert.rejects(asOwner(tx => tx`select public.mcp_retry_calendar_sync(${task})`, 'calendar-reader'), e => e.code === '42501');
  const retry = () => asOwner(async tx => (await tx`select public.mcp_retry_calendar_sync(${task}) AS value`)[0].value);
  const first = await retry();
  assert.equal(first.queued[0].eventId, 'canonical-event');
  assert.equal(first.queued[0].generation, 3);
  await Promise.all([retry(), retry(), retry()]);
  assert.equal(Number((await sql`select count(*) AS n from public.calendar_sync_jobs where task_id = ${task} and status = 'pending'`)[0].n), 1);
  status = await asOwner(async tx => (await tx`select public.mcp_get_calendar_sync_status(${task}) AS value`)[0].value);
  assert.equal(status.tasks[0].syncStatus, 'pending');
  await asOwner(tx => tx`update public.tasks set scheduled_start_at = '2026-12-11T10:00Z', scheduled_end_at = '2026-12-11T11:00Z' where id = ${task}`);
  assert.equal((await sql`select calendar_event_id from public.calendar_sync_jobs where task_id = ${task} and status = 'pending'`)[0].calendar_event_id, 'canonical-event');
  await asOwner(tx => tx`update public.tasks set scheduled_start_at = NULL, scheduled_end_at = NULL, calendar_sync_enabled = false where id = ${task}`);
  assert.equal((await sql`select operation from public.calendar_sync_jobs where task_id = ${task} and status = 'pending'`)[0].operation, 'delete');
  await sql`update public.calendar_sync_jobs set status = 'failed' where task_id = ${task}`;
  status = await asOwner(async tx => (await tx`select public.mcp_get_calendar_sync_status(NULL, true) AS value`)[0].value);
  assert.equal(status.tasks[0].syncStatus, 'failed');
  const cleanupRetry = await retry();
  assert.equal(cleanupRetry.queued[0].eventId, 'canonical-event');
  assert.equal(cleanupRetry.queued[0].operation, 'delete');
  await sql`update public.tasks set scheduled_start_at = '2026-12-10T10:00Z', scheduled_end_at = '2026-12-10T11:00Z', calendar_sync_enabled = true where id = ${task}`;
  await sql`update public.calendar_sync_jobs set status = 'failed', last_error = 'SECRET_REFRESH', updated_at = now() + interval '1 second' where task_id = ${task}`;
  status = await asOwner(async tx => (await tx`select public.mcp_get_calendar_sync_status(NULL, true) AS value`)[0].value);
  assert.equal(status.tasks.length, 1);
  assert.equal(status.tasks[0].syncStatus, 'failed');
  assert.ok(status.tasks[0].failureReason);
  assert.equal(JSON.stringify(status).includes('SECRET'), false);
  await sql`update public.calendar_integration_settings set reconnect_required_at = now() where owner_user_id = ${owner}`;
  assert.equal((await retry()).reason, 'needs_reconnect');
  await sql`update public.calendar_integration_settings set disconnected_at = now() where owner_user_id = ${owner}`;
  assert.equal((await retry()).reason, 'disconnected');
  status = await asOwner(async tx => (await tx`select public.mcp_get_calendar_sync_status(${task}) AS value`)[0].value);
  assert.equal(status.tasks[0].syncStatus, 'disconnected');
  await sql`update public.calendar_integration_settings set disconnected_at = NULL, reconnect_required_at = NULL where owner_user_id = ${owner}`;
  await sql`delete from public.calendar_sync_jobs where task_id = ${task}`;
  await sql`delete from public.calendar_event_mappings where task_id = ${task}`;
  const deterministic = 'ega' + createHash('sha256').update(`ega-house-calendar-event-v1|${owner}|${task}|subject-proof|primary|1`).digest('hex').slice(0, 48);
  assert.equal((await retry()).queued[0].eventId, deterministic);
  assert.equal((await retry()).queued[0].eventId, deterministic);
  await sql`update public.calendar_sync_jobs set status = 'failed' where task_id = ${task}`;
  const bulk = await asOwner(async tx => (await tx`select public.mcp_retry_calendar_sync() AS value`)[0].value);
  assert.equal(bulk.queued[0].eventId, deterministic);
  const bulkReplay = await asOwner(async tx => (await tx`select public.mcp_retry_calendar_sync() AS value`)[0].value);
  assert.equal(bulkReplay.queued.length, 0);
  assert.equal(Number((await sql`select count(*) AS n from public.calendar_sync_jobs where task_id = ${task} and status = 'pending'`)[0].n), 1);
  // Neither a different destination mapping nor a bare legacy link is reused.
  await sql`delete from public.calendar_sync_jobs where task_id = ${task}`;
  await sql`insert into public.calendar_event_mappings (owner_user_id, task_id, destination_key, calendar_id, event_id, generation, metadata_verified) values (${owner}, ${task}, 'old-subject|primary', 'primary', 'foreign-event', 9, true)`;
  await sql`update public.tasks set calendar_event_id = 'foreign-event' where id = ${task}`;
  status = await asOwner(async tx => (await tx`select public.mcp_get_calendar_sync_status(${task}) AS value`)[0].value);
  assert.equal(status.tasks[0].linkedEventId, null);
  assert.equal(status.tasks[0].destinationMismatch, true);
  assert.equal((await retry()).queued[0].eventId, deterministic);
  await sql`insert into public.tasks (owner_user_id, project_id, title) values (${other}, ${project}, 'Other owner task')`;
  status = await asOwner(async tx => (await tx`select public.mcp_get_calendar_sync_status() AS value`)[0].value);
  assert.ok(status.tasks.every(t => t.taskTitle !== 'Other owner task'));

  // --- 0125 regression: all-day tasks must upsert, never delete ---
  await sql`delete from public.calendar_sync_jobs where task_id = ${task}`;
  await sql`delete from public.calendar_sync_run_items where task_id = ${task}`;
  await sql`delete from public.calendar_event_mappings where task_id = ${task}`;
  await sql`insert into public.calendar_event_mappings (owner_user_id, task_id, destination_key, calendar_id, event_id, generation, metadata_verified, last_synced_at) values (${owner}, ${task}, 'subject-proof|primary', 'primary', 'canonical-event', 3, true, now())`;
  await sql`update public.tasks set archived_at = null, completed_at = null, status = 'todo', calendar_sync_enabled = true, scheduled_start_at = '2026-12-02T10:00Z', scheduled_end_at = '2026-12-02T11:00Z', planned_for_date = '2026-12-02', calendar_event_id = 'canonical-event' where id = ${task}`;
  const pendingOperation = async () => (await sql`select operation from public.calendar_sync_jobs where task_id = ${task} and status = 'pending' order by updated_at desc, id desc limit 1`)[0]?.operation;
  // Clearing the timed window on an all-day task keeps the event (upsert).
  await asOwner(tx => tx`update public.tasks set scheduled_start_at = null, scheduled_end_at = null where id = ${task}`);
  assert.equal(await pendingOperation(), 'upsert');
  // Moving the all-day date through MCP also triggers a sync.
  await sql`delete from public.calendar_sync_jobs where task_id = ${task}`;
  await asOwner(tx => tx`update public.tasks set planned_for_date = '2026-12-03' where id = ${task}`);
  assert.equal(await pendingOperation(), 'upsert');

  // --- 0125 regression: a failed delete with run-item-only evidence retries ---
  await sql`delete from public.calendar_sync_jobs where task_id = ${task}`;
  await sql`delete from public.calendar_event_mappings where task_id = ${task}`;
  await sql`delete from public.calendar_sync_run_items where task_id = ${task}`;
  const failedRun = (await sql`insert into public.calendar_sync_runs (owner_user_id, destination_key, calendar_id, status) values (${owner}, 'subject-proof|primary', 'primary', 'completed') returning id`)[0].id;
  await sql`insert into public.calendar_sync_run_items (run_id, owner_user_id, task_id, outcome, error_message) values (${failedRun}, ${owner}, ${task}, 'failed', 'provider failed')`;
  await sql`update public.tasks set archived_at = now(), completed_at = null, status = 'todo', calendar_sync_enabled = false, scheduled_start_at = null, scheduled_end_at = null, planned_for_date = null, calendar_event_id = 'legacy-event', calendar_sync_status = 'failed' where id = ${task}`;
  const failedDelete = await retry();
  assert.equal(failedDelete.ok, true);
  assert.equal(failedDelete.queued[0].operation, 'delete');
  assert.equal(failedDelete.queued[0].eventId, 'legacy-event');

  // --- 0125 regression: genuinely ineligible tasks still report task_ineligible ---
  await sql`delete from public.calendar_sync_jobs where task_id = ${task}`;
  await sql`delete from public.calendar_event_mappings where task_id = ${task}`;
  await sql`delete from public.calendar_sync_run_items where task_id = ${task}`;
  await sql`update public.tasks set archived_at = now(), calendar_sync_enabled = false, scheduled_start_at = null, scheduled_end_at = null, planned_for_date = null, calendar_event_id = null, calendar_sync_status = 'skipped' where id = ${task}`;
  const ineligible = await retry();
  assert.equal(ineligible.ok, false);
  assert.equal(ineligible.reason, 'task_ineligible');

  console.log('PASS: sanitized owner status, permissions, concurrent retries, identity reuse, reschedule/delete, reconnect/disconnect');
  console.log('PASS: all-day upsert (clear times + planned_for_date), run-item failed-delete retry, ineligible guard');
} finally { await sql.end(); }
