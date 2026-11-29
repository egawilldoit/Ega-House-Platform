#!/usr/bin/env node
/** Disposable PostgreSQL proof for MONEY-09 durable day close through 0106. */
import { readFile } from "node:fs/promises";
import { argv, exit } from "node:process";
import postgres from "postgres";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";
const RESOURCE = "https://ega.example.com/api/mcp";
const READ = ["today.read", "timer.read", "personal_ops.read"];
const WRITE = [...READ, "personal_ops.write"];
const tags = JSON.parse(await readFile(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")).entries.map(x => x.tag);
const url = argv[argv.indexOf("--url") + 1];
if (!url) throw new Error("Missing --url");
const sql = postgres(url, { max: 2, onnotice: () => {} });
function assert(ok, message) { if (!ok) throw new Error(message); }
function repeat(character, count) { return character.repeat(count); }
function day(value) { return new Date(value).toISOString().slice(0, 10); }
async function user(owner, fn, clientId = null) {
  return sql.begin(async tx => {
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await tx.unsafe("SELECT set_config('request.jwt.claim.sub', $1, true)", [owner]);
    await tx.unsafe("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({sub: owner, role: "authenticated", aud: clientId ? RESOURCE : "authenticated", ...(clientId ? {client_id: clientId} : {})})]);
    return fn(tx);
  });
}
const close = (tx, periodId, version, date, operationId, fingerprint, included = [], note = "CLOSED proof") =>
  tx.unsafe(`SELECT public.money_close_day(
    $1::uuid,$2::integer,$3::date,$4::text,$5::uuid,$6::text,$7::uuid[],$8::timestamptz
  ) AS result`, [periodId, version, date, note, operationId, fingerprint, included, "2026-11-09T20:00:00.000Z"]);

async function main() {
  try {
    await sql.unsafe("DROP SCHEMA IF EXISTS private CASCADE; DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS auth CASCADE; DROP SCHEMA IF EXISTS automation CASCADE; CREATE SCHEMA public;");
    await sql.unsafe(`DO $x$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='supabase_auth_admin') THEN CREATE ROLE supabase_auth_admin NOLOGIN; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $x$`);
    await sql.unsafe("CREATE SCHEMA auth");
    await sql.unsafe("GRANT USAGE ON SCHEMA public, auth TO anon, authenticated");
    await sql.unsafe("CREATE TABLE auth.users (id uuid PRIMARY KEY, email text NOT NULL)");
    await sql.unsafe("INSERT INTO auth.users VALUES ($1, 'a@example.test'), ($2, 'b@example.test'), ($3, 'c@example.test'), ($4, 'd@example.test')", [A,B,C,D]);
    await sql.unsafe("UPDATE auth.users SET email='ab.mortaki@gmail.com' WHERE id=$1", [A]);
    await sql.unsafe("CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$");
    await sql.unsafe("CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$");
    await sql.unsafe("CREATE SCHEMA automation");
    await sql.unsafe("CREATE TABLE automation.implementation_runs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id varchar(64), linear_issue_id varchar(64), linear_issue_identifier varchar(64), linear_issue_url text, attempt_number integer NOT NULL DEFAULT 1, status varchar(48) NOT NULL DEFAULT 'queued', claimed_by varchar(64), heartbeat_at timestamptz, lease_expires_at timestamptz, started_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), finished_at timestamptz, failure_code varchar(64), pr_number bigint, created_at timestamptz DEFAULT now())");
    for (const tag of tags) {
      const text = await readFile(new URL(`../../drizzle/${tag}.sql`, import.meta.url), "utf8");
      for (const stmt of text.split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean)) await sql.unsafe(stmt);
    }
    console.log(`[MIGRATE] ${tags.length} migrations through ${tags.at(-1)}`);

    const created = await user(A, tx => tx.unsafe(`SELECT (p).id AS id, (p).version AS version
      FROM (SELECT public.money_create_period(
        '2026-11-09'::date,'2026-11-30'::date,'Africa/Casablanca'::text,
        '2026-11-09'::date,'initialized'::text,50000::integer,'2026-11-09'::date,
        repeat('a',64)::text,'{"opening":{"source":"user_entered"}}'::jsonb,
        '{"savingsTargetMinor":12000,"emergencyTargetMinor":3000}'::jsonb,
        '2026-11-09T08:00:00.000Z'::timestamptz) AS p) created`));
    const period = created[0].id;
    await user(A, tx => tx.unsafe("SELECT * FROM public.money_rebase_day_start_baseline($1)", [period]));
    const baseline = await sql.unsafe(`SELECT availability,cash_minor,savings_target_minor,emergency_target_minor
      FROM public.money_day_start_baselines WHERE owner_user_id=$1 AND period_id=$2 AND date='2026-11-09'
      ORDER BY version DESC LIMIT 1`, [A, period]);
    assert(baseline.length === 1 && baseline[0].availability === "available"
      && baseline[0].cash_minor === 50000 && baseline[0].savings_target_minor === 12000
      && baseline[0].emergency_target_minor === 3000,
      "setup baseline is complete before a close");

    for (const [clientId, profile, permissions] of [["money-read", "personal_operations", READ], ["money-write", "personal_operations_writer", WRITE]]) {
      await sql`INSERT INTO public.mcp_authorization_grants
        (owner_user_id,oauth_client_id,resource_uri,client_name,status,permission_profile,permissions,permissions_version,approved_at)
        VALUES (${A}::uuid,${clientId},${RESOURCE},'proof','active',${profile},${sql.json(permissions)},1,now())`;
    }

    // Definer-backed period creation must not let a read-only MCP client write.
    const createArgs = `('2027-02-01'::date,'2027-02-28'::date,'Africa/Casablanca'::text,
      '2027-02-01'::date,'initialized'::text,777000::integer,'2027-02-01'::date,
      repeat('a',64)::text,'{"opening":{"source":"user_entered"}}'::jsonb,
      '{"savingsTargetMinor":0,"emergencyTargetMinor":0}'::jsonb,now())`;
    for (const name of ['money_create_period', 'money_create_period_v3']) {
      const denied = await user(A, tx => tx.unsafe(`SELECT public.${name}${createArgs}`), 'money-read')
        .then(() => false, e => e.code === '42501');
      assert(denied, `read-only MCP client cannot invoke ${name}`);
    }

    const internalPrivilege = await sql.unsafe(`SELECT has_function_privilege(
      'authenticated',
      'public.money_create_period_v3(date,date,text,date,text,integer,date,text,jsonb,jsonb,timestamptz)',
      'EXECUTE') AS allowed`);
    assert(internalPrivilege[0].allowed === false,
      'authenticated clients cannot execute the internal period creation function');
    const internalWriterDenied = await user(A, tx => tx.unsafe(`SELECT public.money_create_period_v3${createArgs}`), 'money-write')
      .then(() => false, e => e.code === '42501');
    assert(internalWriterDenied, 'write-granted MCP clients cannot bypass the period creation wrapper');

    // Read RPCs must enforce the same finance grant as the underlying RLS.
    for (const [query, params] of [
      ["SELECT public.money_ledger_direction_totals('2026-11-09','2026-11-09')", []],
      ["SELECT public.money_day_expense_totals($1,'2026-11-09')", [period]],
      ["SELECT public.money_reserve_inputs($1,'2026-11-09')", [period]],
    ]) {
      const denied = await user(A, tx => tx.unsafe(query, params), "no-such-grant")
        .then(() => false, e => e.code === "42501");
      assert(denied, "an ungranted MCP client cannot call Money read RPCs");
      await user(A, tx => tx.unsafe(query, params), "money-read");
      await user(A, tx => tx.unsafe(query, params));
    }

    const expense = await user(A, tx => tx.unsafe(`INSERT INTO public.personal_expenses
      (owner_user_id,period_id,booking_date,kind,direction,amount_minor,currency,
       category,need_vs_want,purpose,counts_in_daily,idempotency_key,create_fingerprint)
      VALUES ($1,$2,'2026-11-09','expense','out',1100,'MAD',
       'coffee','want','flexible',true,'close-purchase-1',repeat('b',64)) RETURNING id`, [A, period]));
    const expenseId = expense[0].id;

    // A pre-close forward/rewind cycle leaves an older baseline for the next
    // day. Closing must refresh that date instead of reusing the stale row.
    const afterExpense = (await sql.unsafe("SELECT version FROM public.money_periods WHERE id=$1", [period]))[0];
    const forward = await user(A, tx => tx.unsafe(`SELECT * FROM public.money_update_period(
      $1,$2,'2026-11-10'::date,NULL::jsonb,NULL::integer,NULL::text,NULL::text,
      NULL::jsonb,NULL::text,'2026-11-09T12:00:00.000Z'::timestamptz)`, [period, afterExpense.version]));
    assert(forward.length === 1 && day(forward[0].active_date) === "2026-11-10",
      "pre-close setup can move the active date forward");
    const staleBaseline = await sql.unsafe(`SELECT version,cash_minor FROM public.money_day_start_baselines
      WHERE owner_user_id=$1 AND period_id=$2 AND date='2026-11-10' ORDER BY version DESC LIMIT 1`, [A, period]);
    assert(staleBaseline.length === 1 && staleBaseline[0].version === 1 && staleBaseline[0].cash_minor === 48900,
      "the pre-close forward move materializes an older next-day baseline");
    const rewind = await user(A, tx => tx.unsafe(`SELECT * FROM public.money_update_period(
      $1,$2,'2026-11-09'::date,NULL::jsonb,NULL::integer,NULL::text,NULL::text,
      NULL::jsonb,NULL::text,'2026-11-09T12:05:00.000Z'::timestamptz)`, [period, forward[0].version]));
    assert(rewind.length === 1 && day(rewind[0].active_date) === "2026-11-09",
      "pre-close setup can rewind before any close evidence exists");
    // A later movement on the closed day makes the older next-day baseline
    // stale. The close must refresh it rather than inherit the old row.
    await user(A, tx => tx.unsafe(`INSERT INTO public.personal_expenses
      (owner_user_id,period_id,booking_date,kind,direction,amount_minor,currency,
       category,need_vs_want,idempotency_key,create_fingerprint)
      VALUES ($1,$2,'2026-11-09','income','in',1000,'MAD',
       NULL,NULL,'close-income-1',repeat('f',64))`, [A, period]));

    const periodRow = (await sql.unsafe("SELECT version FROM public.money_periods WHERE id=$1", [period]))[0];

    const readerRefresh = await user(A, tx => tx.unsafe("SELECT * FROM public.money_refresh_day_start_baseline($1,'2026-11-10'::date)", [period]), "money-read")
      .then(() => false, e => e.code === "42501");
    assert(readerRefresh, "MCP read grant cannot refresh a baseline");

    // Reader grant cannot close; writer grant can.
    const readerClose = await user(A, tx => close(tx, period, periodRow.version, "2026-11-09", "10000000-0000-4000-8000-000000000001", repeat('c',64), [expenseId]), "money-read")
      .then(() => false, e => e.code === "42501");
    assert(readerClose, "MCP read grant cannot close a day");

    const closed = await user(A, tx => close(tx, period, periodRow.version, "2026-11-09", "10000000-0000-4000-8000-000000000002", repeat('c',64), [expenseId]), "money-write");
    const closedResult = closed[0].result;
    assert(closedResult.status === "closed", "writer grant closes the active day");
    assert(day(closedResult.close.close_date) === "2026-11-09", "close row stores the closed date");
    assert(closedResult.close.is_final_day === false && closedResult.close.lifecycle_after === "tracking", "nonfinal close keeps tracking lifecycle");
    assert(day(closedResult.period.active_date) === "2026-11-10" && closedResult.period.version === periodRow.version + 1, "active date advances exactly one day and version increments once");
    assert(closedResult.close.snapshot.expenseTotalMinor === 1100
      && closedResult.close.snapshot.dailyIncludedSpendMinor === 1100
      && closedResult.close.snapshot.flexibleExpenseTotalMinor === 1100
      && closedResult.close.snapshot.categoryTotals.coffee === 1100,
      "close stores day/category/flexible totals from canonical expenses");
    assert(closedResult.close.snapshot.recordedCashMinor === 49900, "close stores recorded cash through the closed day");
    assert(closedResult.close.snapshot.dailyReference.referenceMinor === 1590
      && closedResult.close.snapshot.dailyReference.dailyRemainingMinor === 490,
      "close stores the versioned day-start reference and remaining allowance");
    assert(closedResult.close.snapshot.reserves.safeFlexibleMinor === 34900,
      "close stores the coherent end-of-day reserve snapshot");
    assert(closedResult.close.snapshot.reserves.recordedCashMinor === 49900
      && closedResult.close.snapshot.reserves.unpaidCommitmentsMinor === 0
      && closedResult.close.snapshot.reserves.fundedSavingsMinor === 0
      && closedResult.close.snapshot.reserves.unfundedSavingsMinor === 12000
      && closedResult.close.snapshot.reserves.emergencyUsedMinor === 0
      && closedResult.close.snapshot.reserves.remainingEmergencyMinor === 3000,
      "close reserves use the close-date cutoff, not mixed day-start funding");
    assert(closedResult.close.algorithm_version === "safe-flexible-start-of-day-v1",
      "close stores the algorithm version");
    const nextBaseline = await sql.unsafe(`SELECT version,availability,cash_minor FROM public.money_day_start_baselines
      WHERE owner_user_id=$1 AND period_id=$2 AND date='2026-11-10' ORDER BY version DESC LIMIT 1`, [A, period]);
    assert(nextBaseline.length === 1 && nextBaseline[0].version === 2
      && nextBaseline[0].availability === "available" && nextBaseline[0].cash_minor === 49900,
      "the next active day is refreshed from the committed close, not the stale baseline");
    const staleRetained = await sql.unsafe(`SELECT cash_minor FROM public.money_day_start_baselines
      WHERE owner_user_id=$1 AND period_id=$2 AND date='2026-11-10' AND version=1`, [A, period]);
    assert(staleRetained.length === 1 && staleRetained[0].cash_minor === 48900,
      "the stale preexisting baseline remains as retained history");
    console.log("[CLOSE] evidence, reference and one-day advance are committed");

    const current = (await sql.unsafe("SELECT active_date,version FROM public.money_periods WHERE id=$1", [period]))[0];
    const replay = await user(A, tx => close(tx, period, periodRow.version, "2026-11-09", "10000000-0000-4000-8000-000000000002", repeat('c',64), [expenseId]), "money-write");
    assert(replay[0].result.status === "replayed", "same operation replays the retained close after the date advanced");
    const repeatedEvidence = await user(A, tx => close(tx, period, current.version, "2026-11-09", "10000000-0000-4000-8000-000000000003", repeat('c',64), [expenseId]));
    assert(repeatedEvidence[0].result.status === "close_date_not_active", "a fresh close for the already-closed date validates the advanced active date");
    const conflicting = await user(A, tx => close(tx, period, current.version, "2026-11-09", "10000000-0000-4000-8000-000000000004", repeat('d',64), [expenseId], "Different note"));
    assert(conflicting[0].result.status === "close_date_not_active", "different evidence for the closed date cannot reopen the day");
    let closeCount = await sql.unsafe("SELECT count(*)::int n FROM public.money_day_closes WHERE owner_user_id=$1 AND period_id=$2", [A, period]);
    assert(closeCount[0].n === 1, "replay and duplicate attempts never create a second close");
    const afterReplay = (await sql.unsafe("SELECT active_date,version FROM public.money_periods WHERE id=$1", [period]))[0];
    assert(day(afterReplay.active_date) === day(current.active_date) && afterReplay.version === current.version,
      "replay never advances or versions the period twice");

    const stale = await user(A, tx => close(tx, period, periodRow.version, "2026-11-10", "10000000-0000-4000-8000-000000000005", repeat('e',64)));
    assert(stale[0].result.status === "stale_version", "stale expected version is refused");
    const skipped = await user(A, tx => close(tx, period, current.version, "2026-11-11", "10000000-0000-4000-8000-000000000006", repeat('e',64)));
    assert(skipped[0].result.status === "close_date_not_active" && day(skipped[0].result.detail) === "2026-11-10",
      "close cannot skip the lagging active date");
    const invalidPurchase = await user(A, tx => close(tx, period, current.version, "2026-11-10", "10000000-0000-4000-8000-000000000007", repeat('e',64), ["99999999-9999-4999-8999-999999999999"]));
    assert(invalidPurchase[0].result.status === "included_movement_invalid", "an unrecorded final purchase prevents closing");
    const unchangedAfterRefusals = (await sql.unsafe("SELECT active_date,version FROM public.money_periods WHERE id=$1", [period]))[0];
    closeCount = await sql.unsafe("SELECT count(*)::int n FROM public.money_day_closes WHERE owner_user_id=$1 AND period_id=$2", [A, period]);
    assert(day(unchangedAfterRefusals.active_date) === day(current.active_date)
      && unchangedAfterRefusals.version === current.version && closeCount[0].n === 1,
      "refused closes leave period state and close evidence unchanged");
    console.log("[REPLAY] duplicate operations replay; stale, skipped and invalid-purchase closes are refused without mutation");

    // A baseline failure after the close insert must roll back the insert and
    // the active-date/version advance together.
    const rollback = await sql.begin(async tx => {
      await tx.unsafe(`CREATE FUNCTION public.money_09_fail_baseline_insert() RETURNS trigger
        LANGUAGE plpgsql SET search_path='' AS $f$ BEGIN RAISE EXCEPTION 'simulated close baseline failure'; END $f$`);
      await tx.unsafe(`CREATE TRIGGER money_09_fail_baseline_insert BEFORE INSERT ON public.money_day_start_baselines
        FOR EACH ROW EXECUTE FUNCTION public.money_09_fail_baseline_insert()`);
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await tx.unsafe("SELECT set_config('request.jwt.claim.sub',$1,true)", [A]);
      await tx.unsafe("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub: A, role: "authenticated", aud: "authenticated"})]);
      try {
        await close(tx, period, current.version, "2026-11-10", "10000000-0000-4000-8000-000000000008", repeat('f',64));
        return false;
      } catch (error) {
        if (!error.message.includes("simulated close baseline failure")) throw error;
        return true;
      }
    }).catch(error => {
      if (error.message.includes("simulated close baseline failure")) return true;
      throw error;
    });
    assert(rollback, "simulated next-day baseline failure is surfaced");
    const afterRollback = (await sql.unsafe("SELECT active_date,version FROM public.money_periods WHERE id=$1", [period]))[0];
    const rollbackDates = await sql.unsafe(`SELECT count(*)::int n FROM public.money_day_start_baselines
      WHERE owner_user_id=$1 AND period_id=$2 AND date='2026-11-11'`, [A, period]);
    closeCount = await sql.unsafe("SELECT count(*)::int n FROM public.money_day_closes WHERE owner_user_id=$1 AND period_id=$2", [A, period]);
    assert(day(afterRollback.active_date) === "2026-11-10" && afterRollback.version === current.version
      && closeCount[0].n === 1 && rollbackDates[0].n === 0,
      "baseline failure atomically rolls back close evidence, active date and version");
    console.log("[ROLLBACK] failed close leaves no close row, no date advance and no next-day baseline");

    // A later correction keeps the original snapshot intact and changes only the
    // live totals.
    await user(A, tx => tx.unsafe(`UPDATE public.personal_expenses
      SET amount_minor=2100, version=version+1, updated_at=now()
      WHERE id=$1 AND owner_user_id=$2`, [expenseId, A]));
    const retained = await sql.unsafe(`SELECT snapshot FROM public.money_day_closes
      WHERE owner_user_id=$1 AND period_id=$2 AND close_date='2026-11-09'`, [A, period]);
    const liveExpense = await sql.unsafe(`SELECT COALESCE(sum(amount_minor),0)::int total
      FROM public.personal_expenses WHERE owner_user_id=$1 AND period_id=$2
        AND booking_date='2026-11-09' AND kind='expense' AND deleted_at IS NULL`, [A, period]);
    assert(retained[0].snapshot.expenseTotalMinor === 1100
      && retained[0].snapshot.categoryTotals.coffee === 1100
      && retained[0].snapshot.recordedCashMinor === 49900,
      "a later correction never rewrites the retained close snapshot");
    assert(liveExpense[0].total === 2100, "live restated totals differ from the retained snapshot, enabling changed-since-close");
    const evidence = await user(A, tx => tx.unsafe(`SELECT close_date,note,snapshot FROM public.money_day_closes
      WHERE owner_user_id=$1 AND period_id=$2`, [A, period]));
    assert(evidence.length === 1 && evidence[0].note === "CLOSED proof", "owner reads the retained CLOSED note and snapshot");
    const isolated = await user(B, tx => tx.unsafe("SELECT count(*)::int n FROM public.money_day_closes"));
    assert(isolated[0].n === 0, "another owner cannot read close evidence through RLS");
    const foreignClose = await user(B, tx => close(tx, period, current.version, "2026-11-10", "20000000-0000-4000-8000-000000000001", repeat('a',64)));
    assert(foreignClose[0].result.status === "not_found", "another owner cannot close this period");
    console.log("[HISTORY] original close is immutable; live totals restate beside it; owner RLS isolates evidence");

    // MONEY-001-A: day close is optional. A tracking active date may skip
    // unclosed days or move forward without a close; it may never move to or
    // behind retained close evidence, and a period still cannot end without its
    // final close.
    const guard = async (label, fn, code = "23514") => {
      const denied = await fn().then(() => false, e => e.code === code);
      assert(denied, label);
    };
    await guard("direct update cannot rewind to a closed date", () => user(A, tx => tx.unsafe(
      "UPDATE public.money_periods SET active_date='2026-11-09', version=version+1 WHERE id=$1", [period])), "42501");
    await guard("direct update cannot rewind behind the retained close", () => user(A, tx => tx.unsafe(
      "UPDATE public.money_periods SET active_date='2026-11-08', version=version+1 WHERE id=$1", [period])), "42501");
    await guard("authenticated callers cannot directly end periods", () => user(A, tx => tx.unsafe(
      "UPDATE public.money_periods SET lifecycle='ended', version=version+1 WHERE id=$1", [period])), "42501");
    await guard("the transition trigger requires final close evidence even for a privileged write", () => sql.unsafe(
      "UPDATE public.money_periods SET lifecycle='ended', version=version+1 WHERE id=$1", [period]));
    // Skipping Nov 10 to Nov 11 is now a normal calendar move, not a close.
    // The active date is written only by the definitions RPC so the day-start
    // baseline is refreshed in the same operation.
    const advanced = await user(A, tx => tx.unsafe(
      `SELECT * FROM public.money_update_period($1,$2,'2026-11-11'::date,NULL::jsonb,NULL::integer,NULL::text,NULL::text,NULL::jsonb,NULL::text,now()::timestamptz)`,
      [period, current.version]));
    assert(advanced.length === 1 && day(advanced[0].active_date) === "2026-11-11"
      && advanced[0].version === current.version + 1,
      "a tracking active date may skip an unclosed day without a close");
    const closesAfterSkip = await sql.unsafe(
      "SELECT count(*)::int n FROM public.money_day_closes WHERE owner_user_id=$1 AND period_id=$2",
      [A, period]);
    assert(closesAfterSkip[0].n === 1, "a calendar move never fabricates a close row");
    // The settings path uses the same policy; it cannot reopen attested history.
    await guard("period settings cannot rewind a closed date", () => user(A, tx => tx.unsafe(
      `SELECT * FROM public.money_update_period($1,$2,'2026-11-09'::date,NULL::jsonb,NULL::integer,NULL::text,NULL::text,NULL::jsonb,NULL::text,now()::timestamptz)`,
      [period, advanced[0].version])), "23514");
    const settingsAdvanced = await user(A, tx => tx.unsafe(
      `SELECT * FROM public.money_update_period($1,$2,'2026-11-12'::date,NULL::jsonb,NULL::integer,NULL::text,NULL::text,NULL::jsonb,NULL::text,now()::timestamptz)`,
      [period, advanced[0].version]));
    assert(settingsAdvanced.length === 1 && day(settingsAdvanced[0].active_date) === "2026-11-12",
      "period settings advance the active date without a close");
    await guard("direct baseline inserts are not a write path", () => user(A, tx => tx.unsafe(
      `INSERT INTO public.money_day_start_baselines(owner_user_id,period_id,date,version,algorithm_version,availability,unavailable_reason)
       VALUES($1,$2,'2026-11-13',99,'v1','unavailable','forged')`, [A, period])), "42501");
    await guard("direct policy inserts are not a write path", () => user(A, tx => tx.unsafe(
      `INSERT INTO public.money_policy_versions(owner_user_id,period_id,version,effective_date,policy)
       VALUES($1,$2,99,'2026-11-13','{}'::jsonb)`, [A, period])), "42501");
    const sameDateUpdate = await user(A, tx => tx.unsafe(
      "UPDATE public.money_periods SET settings=settings, version=version+1 WHERE id=$1 RETURNING id", [period]));
    assert(sameDateUpdate.length === 1, "same-date settings updates remain allowed after a close");
    const afterGuard = (await sql.unsafe("SELECT active_date,version FROM public.money_periods WHERE id=$1", [period]))[0];
    assert(day(afterGuard.active_date) === "2026-11-12"
      && afterGuard.version === current.version + 3,
      "only explicit active-date moves and the same-date settings update versioned the period");
    console.log("[GUARD] optional date moves skip closes; retained closes cannot be reopened; forged evidence inserts are denied");

    // Final tracked day: retain the end date, end the period and require rollover.
    const finalPeriodRows = await user(B, tx => tx.unsafe(`SELECT (p).id AS id, (p).version AS version
      FROM (SELECT public.money_create_period(
        '2026-10-01'::date,'2026-10-01'::date,'Africa/Casablanca'::text,
        '2026-10-01'::date,'initialized'::text,50000::integer,'2026-10-01'::date,
        repeat('a',64)::text,'{"opening":{"source":"user_entered"}}'::jsonb,
        '{"savingsTargetMinor":12000,"emergencyTargetMinor":3000}'::jsonb,
        '2026-10-01T08:00:00.000Z'::timestamptz) AS p) created`));
    const finalPeriod = finalPeriodRows[0].id;
    await user(B, tx => tx.unsafe("SELECT * FROM public.money_rebase_day_start_baseline($1)", [finalPeriod]));
    const finalVersion = (await sql.unsafe("SELECT version FROM public.money_periods WHERE id=$1", [finalPeriod]))[0].version;
    const periodsBefore = await sql.unsafe("SELECT count(*)::int n FROM public.money_periods WHERE owner_user_id=$1", [B]);
    const finalClose = await user(B, tx => close(tx, finalPeriod, finalVersion, "2026-10-01", "20000000-0000-4000-8000-000000000002", repeat('b',64)));
    const finalResult = finalClose[0].result;
    assert(finalResult.status === "closed" && finalResult.close.is_final_day === true
      && finalResult.close.lifecycle_after === "ended",
      "closing the final day records a final-day close");
    assert(day(finalResult.period.active_date) === "2026-10-01" && finalResult.period.lifecycle === "ended"
      && finalResult.period.version === finalVersion + 1,
      "final-day close retains the end date and ends the period");
    const periodsAfter = await sql.unsafe("SELECT count(*)::int n FROM public.money_periods WHERE owner_user_id=$1", [B]);
    assert(periodsAfter[0].n === periodsBefore[0].n, "final-day close never silently creates a new period");
    const endedClose = await user(B, tx => close(tx, finalPeriod, finalVersion + 1, "2026-10-01", "20000000-0000-4000-8000-000000000003", repeat('c',64)));
    assert(endedClose[0].result.status === "period_not_tracking", "an ended period refuses further routine closes");
    const endedBaseline = await sql.unsafe("SELECT count(*)::int n FROM public.money_day_start_baselines WHERE owner_user_id=$1 AND period_id=$2 AND date>'2026-10-01'", [B, finalPeriod]);
    assert(endedBaseline[0].n === 0, "final-day close materializes no baseline beyond the period");
    console.log("[FINAL] final day retains end date, ends the period and requires explicit rollover");

    // Coherent cutoff reserves: end-of-day cash, funded savings, emergency usage
    // and a same-day waived commitment all share the close-date cutoff, while
    // the daily reference keeps the day-start baseline.
    const cutoffRows = await user(B, tx => tx.unsafe(`SELECT (p).id AS id, (p).version AS version
      FROM (SELECT public.money_create_period(
        '2026-12-01'::date,'2026-12-31'::date,'Africa/Casablanca'::text,
        '2026-12-01'::date,'initialized'::text,100000::integer,'2026-12-01'::date,
        repeat('a',64)::text,'{"opening":{"source":"user_entered"}}'::jsonb,
        '{"savingsTargetMinor":20000,"emergencyTargetMinor":5000}'::jsonb,
        '2026-12-01T08:00:00.000Z'::timestamptz) AS p) created`));
    const cutoffPeriod = cutoffRows[0].id;
    await sql.unsafe(`INSERT INTO public.money_obligations
      (owner_user_id,kind,description,amount_minor,period_start,period_end,due_date,
       purpose,counts_in_daily,state,state_effective_date,state_history,
       idempotency_key,create_fingerprint,created_at)
      VALUES ($1,'bill','same-day waiver',2000,'2026-12-01','2026-12-31','2026-12-10',
       'fixed',true,'waived','2026-12-01',
       jsonb_build_array(
         jsonb_build_object('state','pending','effectiveDate','2026-11-30','version',1),
         jsonb_build_object('state','waived','effectiveDate','2026-12-01','version',2)),
       'cutoff-waiver',repeat('1',64),'2026-11-30T12:00:00Z')`, [B]);
    await user(B, tx => tx.unsafe("SELECT * FROM public.money_rebase_day_start_baseline($1)", [cutoffPeriod]));
    await user(B, tx => tx.unsafe(`INSERT INTO public.personal_expenses
      (owner_user_id,period_id,booking_date,kind,direction,amount_minor,currency,
       category,need_vs_want,purpose,counts_in_daily,idempotency_key,create_fingerprint)
      VALUES
       ($1,$2,'2026-12-01','savings_transfer','out',5000,'MAD',NULL,NULL,NULL,false,'cutoff-savings',repeat('2',64)),
       ($1,$2,'2026-12-01','expense','out',1000,'MAD','health','need','emergency',true,'cutoff-emergency',repeat('3',64)),
       ($1,$2,'2026-12-01','expense','out',3000,'MAD','groceries','need','flexible',true,'cutoff-expense',repeat('4',64))`,
      [B, cutoffPeriod]));
    const cutoffVersion = (await sql.unsafe("SELECT version FROM public.money_periods WHERE id=$1", [cutoffPeriod]))[0].version;
    const cutoffClose = await user(B, tx => close(tx, cutoffPeriod, cutoffVersion, "2026-12-01",
      "20000000-0000-4000-8000-000000000004", repeat('e',64)));
    const cutoffResult = cutoffClose[0].result;
    assert(cutoffResult.status === "closed", "cutoff reserve scenario closes the day");
    const cutoffSnapshot = cutoffResult.close.snapshot;
    assert(cutoffSnapshot.recordedCashMinor === 91000,
      "cutoff cash includes the day's savings, emergency and flexible outflows");
    assert(cutoffSnapshot.reserves.recordedCashMinor === 91000
      && cutoffSnapshot.reserves.unpaidCommitmentsMinor === 0
      && cutoffSnapshot.reserves.fundedSavingsMinor === 5000
      && cutoffSnapshot.reserves.unfundedSavingsMinor === 15000
      && cutoffSnapshot.reserves.emergencyUsedMinor === 1000
      && cutoffSnapshot.reserves.remainingEmergencyMinor === 4000
      && cutoffSnapshot.reserves.safeFlexibleMinor === 72000,
      "cutoff reserves use end-of-day cash, funding, emergency use and waived commitments coherently");
    assert(cutoffSnapshot.dailyReference.safePoolMinor === 73000
      && cutoffSnapshot.dailyReference.referenceMinor === 2354
      && cutoffSnapshot.dailyReference.dailyRemainingMinor === -1646,
      "the daily reference remains the separate day-start projection");
    console.log("[CUTOFF] reserves use one close-date cutoff; the daily reference keeps day-start inputs");

    // Canonical predicate parity: an unassigned legacy ledger row (period_id
    // NULL) is part of canonical owner + booking-date cash/day totals, so the
    // stored close and the live restated reads must agree immediately. Future
    // commitments stay reserved, and only expense outflows may be included.
    const canonicalRows = await user(D, tx => tx.unsafe(`SELECT (p).id AS id, (p).version AS version, (p).opening_movement_id AS opening
      FROM (SELECT public.money_create_period(
        '2027-01-05'::date,'2027-01-31'::date,'Africa/Casablanca'::text,
        '2027-01-05'::date,'initialized'::text,100000::integer,'2027-01-05'::date,
        repeat('a',64)::text,'{"opening":{"source":"user_entered"}}'::jsonb,
        '{"savingsTargetMinor":10000,"emergencyTargetMinor":2000}'::jsonb,
        '2027-01-05T08:00:00.000Z'::timestamptz) AS p) created`));
    const canonicalPeriod = canonicalRows[0].id;
    await sql.unsafe(`INSERT INTO public.money_obligations
      (owner_user_id,kind,description,amount_minor,period_start,period_end,due_date,
       purpose,counts_in_daily,state,state_effective_date,state_history,payment_evidence,
       idempotency_key,create_fingerprint,created_at)
      VALUES
       ($1,'bill','future due commitment',2000,'2027-01-05','2027-01-31','2027-01-20',
        'fixed',false,'pending','2027-01-01','[]'::jsonb,NULL,'canonical-future',repeat('1',64),'2027-01-01T12:00:00Z'),
       ($1,'bill','paid before close',7000,'2027-01-05','2027-01-31','2027-01-06',
        'fixed',false,'paid','2027-01-05',jsonb_build_array(
          jsonb_build_object('state','pending','effectiveDate','2027-01-01','version',1),
          jsonb_build_object('state','paid','effectiveDate','2027-01-05','version',2)),
        jsonb_build_object('kind','reconciled_historical_import','reference','proof','note',NULL,'importedAt','2027-01-05T00:00:00Z'),
        'canonical-paid',repeat('2',64),'2027-01-01T12:00:00Z'),
       ($1,'bill','waived on close date',900,'2027-01-05','2027-01-31','2027-01-25',
        'fixed',false,'waived','2027-01-05',jsonb_build_array(
          jsonb_build_object('state','pending','effectiveDate','2027-01-01','version',1),
          jsonb_build_object('state','waived','effectiveDate','2027-01-05','version',2)),
        NULL,'canonical-waived',repeat('3',64),'2027-01-01T12:00:00Z'),
       ($1,'bill','future window commitment',1500,'2027-01-19','2027-01-25','2027-01-20',
        'fixed',false,'pending','2027-01-01','[]'::jsonb,NULL,'canonical-future-window',repeat('a',64),'2027-01-01T12:00:00Z'),
       ($1,'bill','previously recorded paid import',3100,'2027-01-05','2027-01-31','2027-01-20',
        'fixed',false,'paid','2027-01-01','[]'::jsonb,
        jsonb_build_object('kind','reconciled_historical_import','reference','past-proof','note',NULL,'importedAt','2027-01-04T00:00:00Z'),
        'canonical-past-import',repeat('c',64),'2027-01-04T12:00:00Z'),
       ($1,'bill','future recorded import',3000,'2027-01-19','2027-01-25','2027-01-20',
        'fixed',false,'paid','2027-01-01','[]'::jsonb,
        jsonb_build_object('kind','reconciled_historical_import','reference','future-proof','note',NULL,'importedAt','2027-01-19T00:00:00Z'),
        'canonical-future-import',repeat('b',64),'2027-01-19T12:00:00Z')`, [D]);
    const canonicalBaseline = await user(D, tx => tx.unsafe("SELECT * FROM public.money_rebase_day_start_baseline($1)", [canonicalPeriod]));
    // The paid and waived transitions occur on the close date, so both remain
    // pending at the exclusive day-start cutoff: 2000 + 7000 + 900 + 1500.
    assert(canonicalBaseline[0].availability === "available" && canonicalBaseline[0].commitments_minor === 11400,
      "the day-start baseline includes same-day transitions and excludes the later-recorded paid import");
    const canonicalExpense = await user(D, tx => tx.unsafe(`INSERT INTO public.personal_expenses
      (owner_user_id,period_id,booking_date,kind,direction,amount_minor,currency,
       category,need_vs_want,purpose,counts_in_daily,idempotency_key,create_fingerprint)
      VALUES ($1,$2,'2027-01-05','expense','out',1100,'MAD',
       'coffee','want','flexible',true,'canonical-expense',repeat('4',64)) RETURNING id`, [D, canonicalPeriod]));
    await user(D, tx => tx.unsafe(`INSERT INTO public.personal_expenses
      (owner_user_id,period_id,booking_date,kind,direction,amount_minor,currency,
       category,need_vs_want,purpose,counts_in_daily,idempotency_key,create_fingerprint)
      VALUES ($1,NULL,'2027-01-05','expense','out',2200,'MAD',
       'groceries','need','flexible',true,'canonical-legacy-out',repeat('5',64))`, [D]));
    const canonicalIncome = await user(D, tx => tx.unsafe(`INSERT INTO public.personal_expenses
      (owner_user_id,period_id,booking_date,kind,direction,amount_minor,currency,
       idempotency_key,create_fingerprint)
      VALUES ($1,$2,'2027-01-05','income','in',5000,'MAD',
       'canonical-income',repeat('6',64)) RETURNING id`, [D, canonicalPeriod]));
    await user(D, tx => tx.unsafe(`INSERT INTO public.personal_expenses
      (owner_user_id,period_id,booking_date,kind,direction,amount_minor,currency,
       idempotency_key,create_fingerprint)
      VALUES ($1,NULL,'2027-01-05','income','in',1000,'MAD',
       'canonical-legacy-in',repeat('7',64))`, [D]));
    const canonicalSavings = await user(D, tx => tx.unsafe(`INSERT INTO public.personal_expenses
      (owner_user_id,period_id,booking_date,kind,direction,amount_minor,currency,
       idempotency_key,create_fingerprint)
      VALUES ($1,$2,'2027-01-05','savings_transfer','out',3000,'MAD',
       'canonical-savings',repeat('8',64)) RETURNING id`, [D, canonicalPeriod]));
    await user(D, tx => tx.unsafe(`INSERT INTO public.personal_expenses
      (owner_user_id,period_id,booking_date,kind,direction,amount_minor,currency,
       category,need_vs_want,purpose,counts_in_daily,idempotency_key,create_fingerprint)
      VALUES ($1,$2,'2027-01-05','expense','out',500,'MAD',
       'health','need','emergency',true,'canonical-emergency',repeat('9',64))`, [D, canonicalPeriod]));

    const canonicalVersion = (await sql.unsafe("SELECT version FROM public.money_periods WHERE id=$1", [canonicalPeriod]))[0].version;
    const rejectNonExpense = async (label, id, operationId) => {
      const attempt = await user(D, tx => close(tx, canonicalPeriod, canonicalVersion, "2027-01-05", operationId, repeat('a',64), [id]));
      assert(attempt[0].result.status === "included_movement_invalid", label);
    };
    await rejectNonExpense("an included income row is not a final purchase", canonicalIncome[0].id, "40000000-0000-4000-8000-000000000001");
    await rejectNonExpense("an included savings transfer is not a final purchase", canonicalSavings[0].id, "40000000-0000-4000-8000-000000000002");
    await rejectNonExpense("an included opening row is not a final purchase", canonicalRows[0].opening, "40000000-0000-4000-8000-000000000003");
    const canonicalBeforeClose = (await sql.unsafe("SELECT active_date,version FROM public.money_periods WHERE id=$1", [canonicalPeriod]))[0];
    const canonicalCloseCount = await sql.unsafe("SELECT count(*)::int n FROM public.money_day_closes WHERE owner_user_id=$1 AND period_id=$2", [D, canonicalPeriod]);
    assert(day(canonicalBeforeClose.active_date) === "2027-01-05"
      && canonicalBeforeClose.version === canonicalVersion && canonicalCloseCount[0].n === 0,
      "non-expense inclusion refusals leave the period and close evidence unchanged");

    const canonicalClose = await user(D, tx => close(tx, canonicalPeriod, canonicalVersion, "2027-01-05",
      "40000000-0000-4000-8000-000000000004", repeat('a',64), [canonicalExpense[0].id]));
    const canonicalResult = canonicalClose[0].result;
    assert(canonicalResult.status === "closed", "canonical close scenario closes the day");
    const canonicalSnapshot = canonicalResult.close.snapshot;
    assert(canonicalSnapshot.expenseTotalMinor === 3800
      && canonicalSnapshot.dailyIncludedSpendMinor === 3800
      && canonicalSnapshot.flexibleExpenseTotalMinor === 3300
      && canonicalSnapshot.fixedExpenseTotalMinor === 0
      && canonicalSnapshot.emergencyExpenseTotalMinor === 500
      && canonicalSnapshot.categoryTotals.coffee === 1100
      && canonicalSnapshot.categoryTotals.groceries === 2200
      && canonicalSnapshot.categoryTotals.health === 500,
      "close day totals include legacy unassigned rows from the canonical owner/date predicate");
    assert(canonicalSnapshot.recordedCashMinor === 99200,
      "close cash includes unassigned legacy inflows and outflows");
    assert(canonicalSnapshot.reserves.recordedCashMinor === 99200
      && canonicalSnapshot.reserves.unpaidCommitmentsMinor === 3500
      && canonicalSnapshot.reserves.fundedSavingsMinor === 3000
      && canonicalSnapshot.reserves.unfundedSavingsMinor === 7000
      && canonicalSnapshot.reserves.emergencyUsedMinor === 500
      && canonicalSnapshot.reserves.remainingEmergencyMinor === 1500
      && canonicalSnapshot.reserves.safeFlexibleMinor === 87200,
      "close reserves keep both future-due commitments and use one cutoff");
    assert(canonicalSnapshot.dailyReference.safePoolMinor === 76600
      && canonicalSnapshot.dailyReference.referenceMinor === 2837
      && canonicalSnapshot.dailyReference.dailyRemainingMinor === -963,
      "day-start reference reserves the same future commitments before the date");

    const canonicalLive = await user(D, tx => tx.unsafe("SELECT public.money_reserve_inputs($1,'2027-01-05'::date) AS result", [canonicalPeriod]));
    assert(canonicalLive[0].result.available === true
      && canonicalLive[0].result.recordedCashMinor === canonicalSnapshot.reserves.recordedCashMinor
      && canonicalLive[0].result.unpaidCommitmentsMinor === canonicalSnapshot.reserves.unpaidCommitmentsMinor
      && canonicalLive[0].result.fundedSavingsMinor === canonicalSnapshot.reserves.fundedSavingsMinor
      && canonicalLive[0].result.emergencyUsedMinor === canonicalSnapshot.reserves.emergencyUsedMinor,
      "close reserve evidence and the live reserve read are the same canonical inputs");
    const canonicalDay = await user(D, tx => tx.unsafe("SELECT public.money_day_expense_totals($1,'2027-01-05'::date) AS result", [canonicalPeriod]));
    const canonicalLedger = await user(D, tx => tx.unsafe("SELECT public.money_ledger_direction_totals('2027-01-05'::date,'2027-01-05'::date) AS result"));
    assert(canonicalDay[0].result.complete === true
      && canonicalDay[0].result.expenseTotalMinor === canonicalSnapshot.expenseTotalMinor
      && canonicalDay[0].result.dailyIncludedSpendMinor === canonicalSnapshot.dailyIncludedSpendMinor
      && canonicalDay[0].result.categoryTotals.groceries === 2200,
      "live day totals are the same canonical aggregate as the stored close");
    assert(canonicalLedger[0].result.inflowsMinor === 6000 && canonicalLedger[0].result.outflowsMinor === 6800,
      "canonical cash aggregate includes legacy unassigned movements and excludes opening");
    console.log("[CANONICAL] legacy rows, future commitments and expense-only inclusion match close and live reads");

    // A timestamp just after local midnight must not appear in that day's
    // exclusive day-start snapshot, even when its UTC date is the previous day.
    const zoneOwner = "55555555-5555-4555-8555-555555555555";
    await sql.unsafe("INSERT INTO auth.users VALUES ($1, 'zone@example.test')", [zoneOwner]);
    const zoneRows = await user(zoneOwner, tx => tx.unsafe(`SELECT (p).id AS id, (p).version AS version
      FROM (SELECT public.money_create_period(
        '2026-10-05'::date,'2026-10-31'::date,'Asia/Tokyo'::text,
        '2026-10-05'::date,'initialized'::text,10000::integer,'2026-10-05'::date,
        repeat('a',64)::text,'{"opening":{"source":"user_entered"}}'::jsonb,
        '{"savingsTargetMinor":0,"emergencyTargetMinor":0}'::jsonb,
        '2026-10-05T00:00:00Z'::timestamptz) AS p) created`));
    const zonePeriod = zoneRows[0].id;
    await user(zoneOwner, tx => tx.unsafe("SELECT * FROM public.money_rebase_day_start_baseline($1)", [zonePeriod]));
    await sql.unsafe(`INSERT INTO public.money_obligations
      (owner_user_id,kind,description,amount_minor,period_start,period_end,due_date,
       purpose,counts_in_daily,state,state_effective_date,state_history,idempotency_key,create_fingerprint,created_at)
      VALUES ($1,'bill','after local midnight',5000,'2026-10-05','2026-10-31','2026-10-20',
       'fixed',false,'pending','2026-10-05','[]'::jsonb,'zone-pending',repeat('d',64),'2026-10-05T15:30:00Z')`, [zoneOwner]);
    const zoneVersion = (await sql.unsafe("SELECT version FROM public.money_periods WHERE id=$1", [zonePeriod]))[0].version;
    await user(zoneOwner, tx => tx.unsafe(`SELECT * FROM public.money_update_period(
      $1,$2,'2026-10-06'::date,NULL::jsonb,NULL::integer,NULL::text,NULL::text,
      NULL::jsonb,NULL::text,'2026-10-06T08:00:00Z'::timestamptz)`, [zonePeriod, zoneVersion]));
    const zoneBaseline = await sql.unsafe(`SELECT availability,commitments_minor FROM public.money_day_start_baselines
      WHERE period_id=$1 AND date='2026-10-06' ORDER BY version DESC LIMIT 1`, [zonePeriod]);
    assert(zoneBaseline.length === 1 && zoneBaseline[0].availability === 'available'
      && zoneBaseline[0].commitments_minor === 0, `day-start cutoff uses the period timezone: ${JSON.stringify(zoneBaseline)}`);
    console.log("[TIMEZONE] day-start obligation cutoff uses the period's local date");

    // Baseline remains unavailable without explicit setup, so a close cannot
    // invent a zero baseline.
    const unsetRows = await user(C, tx => tx.unsafe(`SELECT (p).id AS id, (p).version AS version
      FROM (SELECT public.money_create_period(
        '2026-10-05'::date,'2026-10-06'::date,'Africa/Casablanca'::text,
        '2026-10-05'::date,'initialized'::text,1000::integer,'2026-10-05'::date,
        repeat('a',64)::text,'{"opening":{"source":"user_entered"}}'::jsonb,
        '{"savingsTargetMinor":0,"emergencyTargetMinor":0}'::jsonb,
        '2026-10-05T08:00:00.000Z'::timestamptz) AS p) created`));
    const unsetPeriod = unsetRows[0].id;
    const incomplete = await user(C, tx => close(tx, unsetPeriod, unsetRows[0].version, "2026-10-05", "30000000-0000-4000-8000-000000000001", repeat('d',64)));
    assert(incomplete[0].result.status === "baseline_unavailable", "initial setup must be explicitly completed before closing");
    const unsetAfter = (await sql.unsafe("SELECT active_date,version FROM public.money_periods WHERE id=$1", [unsetPeriod]))[0];
    assert(day(unsetAfter.active_date) === "2026-10-05" && unsetAfter.version === unsetRows[0].version,
      "an unavailable baseline leaves the active date unchanged");
    const unsetCloses = await sql.unsafe("SELECT count(*)::int n FROM public.money_day_closes WHERE owner_user_id=$1 AND period_id=$2", [C, unsetPeriod]);
    assert(unsetCloses[0].n === 0, "an unavailable baseline stores no close");
    console.log("[BASELINE] incomplete setup refuses close instead of inventing zero inputs");

    // Pre-first-close active-date positioning is explicit MONEY-03/08 setup, not
    // a close: it creates no close evidence, and a close request still cannot
    // skip the positioned active date. Once close evidence exists the transition
    // guard makes every later move close-driven.
    const setupBefore = (await sql.unsafe("SELECT version,active_date FROM public.money_periods WHERE id=$1", [unsetPeriod]))[0];
    assert(day(setupBefore.active_date) === "2026-10-05", "the fresh period starts on its active date");
    const positioned = await user(C, tx => tx.unsafe(`SELECT * FROM public.money_update_period(
      $1,$2,'2026-10-06'::date,NULL::jsonb,NULL::integer,NULL::text,NULL::text,
      NULL::jsonb,NULL::text,'2026-10-05T20:00:00.000Z'::timestamptz)`, [unsetPeriod, setupBefore.version]));
    assert(positioned.length === 1 && day(positioned[0].active_date) === "2026-10-06",
      "pre-first-close positioning remains explicit setup and never claims a close");
    const positionedCloses = await sql.unsafe("SELECT count(*)::int n FROM public.money_day_closes WHERE owner_user_id=$1 AND period_id=$2", [C, unsetPeriod]);
    assert(positionedCloses[0].n === 0, "pre-close positioning creates no close evidence");
    const prepSkip = await user(C, tx => close(tx, unsetPeriod, positioned[0].version, "2026-10-05",
      "30000000-0000-4000-8000-000000000002", repeat('b',64)));
    assert(prepSkip[0].result.status === "close_date_not_active",
      "a distinct-date close cannot skip the positioned active date");
    await user(C, tx => tx.unsafe(`SELECT * FROM public.money_update_period(
      $1,$2,'2026-10-05'::date,NULL::jsonb,NULL::integer,NULL::text,NULL::text,
      NULL::jsonb,NULL::text,'2026-10-05T20:05:00.000Z'::timestamptz)`, [unsetPeriod, positioned[0].version]));
    const rewound = (await sql.unsafe("SELECT active_date FROM public.money_periods WHERE id=$1", [unsetPeriod]))[0];
    assert(day(rewound.active_date) === "2026-10-05", "pre-close setup can still rewind without close evidence");
    console.log("[SETUP] pre-first-close positioning is explicit setup; close requests still cannot skip");

    console.log("MONEY-09 day-close proof passed (journal tail through MONEY-001-A).");
  } catch (error) {
    console.error(error);
    exit(1);
  } finally {
    await sql.end();
  }
}
await main();
