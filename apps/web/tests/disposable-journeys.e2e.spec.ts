import { readFile } from "node:fs/promises";
import { test, expect, ownerClient } from "./disposable-fixtures";
import { signInPwaOwner, setUnreadNotificationsForOwner } from "./pwa-fixtures";

/**
 * Server-rendered controlled inputs snap back if a test types before React has
 * attached its handlers. Wait for the client property React installs on the
 * node rather than sleeping for an arbitrary interval.
 */
async function waitForClientHydration(
  page: import("@playwright/test").Page,
  selector: string,
) {
  await page.waitForFunction((target) => {
    const element = document.querySelector(target);
    return (
      element !== null &&
      Object.keys(element).some((key) => key.startsWith("__reactProps"))
    );
  }, selector);
}

test("created task persists and owner B cannot read, update or delete it", async ({ page, owners }) => {
  await signInPwaOwner(page, owners.ownerA, "/tasks");
  const title = "E2E owner A private task";
  await page.getByTestId("tasks-new-task").click();
  const createDialog = page.getByRole("dialog", { name: "Create", exact: true });
  await createDialog.getByLabel("Project", { exact: true }).selectOption({ label: "E2E workspace" });
  await createDialog.getByLabel("Task title", { exact: true }).fill(title);
  await createDialog.getByRole("button", { name: "Create task", exact: true }).click();
  // Creation revalidates /tasks, so the list can briefly render a duplicate row
  // while the router refresh settles. Assert exactly one canonical task link:
  // this retries through that transient state yet still fails if the task is
  // rendered twice once the workbench is stable.
  const createdTaskLink = page.getByRole("link", {
    name: `Open ${title} details`,
    exact: true,
  });
  await expect(createdTaskLink).toHaveCount(1);
  await page.reload();
  await expect(createdTaskLink).toHaveCount(1);

  const a = await ownerClient(owners.ownerA);
  const b = await ownerClient(owners.ownerB);
  const own = await a.from("tasks").select("id,title,status").eq("title", title).single();
  expect(own.error).toBeNull();
  if (!own.data) throw new Error("Created task is missing under its ordinary owner session.");
  const id = own.data.id;
  const read = await b.from("tasks").select("id").eq("id", id);
  expect(read.error).toBeNull();
  expect(read.data).toEqual([]);
  const update = await b.from("tasks").update({ title: "B changed A" }).eq("id", id).select("id");
  expect(update.error).toBeNull();
  expect(update.data).toEqual([]);
  const remove = await b.from("tasks").delete().eq("id", id).select("id");
  expect(remove.error).toBeNull();
  expect(remove.data).toEqual([]);
  const unchanged = await a.from("tasks").select("id,title,status").eq("id", id).single();
  expect(unchanged.error).toBeNull();
  expect(unchanged.data).toEqual(own.data);
  await page.context().clearCookies();
  await signInPwaOwner(page, owners.ownerB, "/tasks");
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
});

test("Money survives reload, exports only the owner, then edits and deletes", async ({ page, owners }) => {
  await signInPwaOwner(page, owners.ownerA, "/today");
  // Keep the purchase timestamp stable across a lost-response retry at a minute boundary.
  await page.clock.setFixedTime(new Date());
  await page.getByRole("button", { name: "Quick expense", exact: true }).click();
  const quick = page.getByRole("dialog", { name: "Quick expense", exact: true });
  await quick.getByLabel("Amount (MAD)", { exact: true }).fill("12.50");
  await quick.getByRole("button", { name: "coffee", exact: true }).click();
  await quick.getByLabel("Merchant (optional)").fill("E2E owner A coffee");
  let committedResponseLost = false;
  await page.route("**/today", async route => {
    if (!committedResponseLost && route.request().method() === "POST" && route.request().headers()["next-action"]) {
      const response = await route.fetch({ maxRedirects: 0 });
      expect(response.ok()).toBe(true);
      committedResponseLost = true;
      await route.abort("failed");
    } else await route.continue();
  });
  await quick.getByRole("button", { name: "Save expense", exact: true }).click();
  await expect(quick.getByRole("alert")).toContainText("Your entries are still here");
  expect(committedResponseLost).toBe(true);
  await quick.getByRole("button", { name: "Save expense", exact: true }).click();
  await expect(quick.getByRole("status")).toContainText("Expense saved");
  await quick.getByRole("button", { name: "Close quick expense" }).click();
  await page.goto("/money");
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: "E2E owner A coffee" });
  await expect(row).toHaveCount(1);
  // The counted-visit UX was intentionally retired in PR-05; the expense row
  // remains a plain ledger row. Counted-visit allocation semantics are covered
  // by the Money budget/coffee unit tests, not by this owner-isolation journey.
  const a = await ownerClient(owners.ownerA);
  const expenses = await a.from("personal_expenses").select("id,amount_minor,occurred_at,booking_date").is("deleted_at", null);
  expect(expenses.error).toBeNull();
  expect(expenses.data).toHaveLength(1);
  const expense = expenses.data?.[0];
  if (!expense) throw new Error("Expense was not persisted.");
  expect(expense.amount_minor).toBe(1250);
  const b = await ownerClient(owners.ownerB);
  const seededB = await b.from("personal_expenses").insert({
    owner_user_id: owners.ownerB.id, amount_minor: 9900, currency: "MAD", category: "coffee",
    merchant: "E2E private B expense", need_vs_want: "want", occurred_at: expense.occurred_at,
    idempotency_key: "e2e-export-b", create_fingerprint: "b".repeat(64),
  }).select("booking_date").single();
  expect(seededB.error).toBeNull();
  const day = expense.booking_date;
  expect(seededB.data?.booking_date).toBe(day);
  const downloadPromise = page.waitForEvent("download");
  await page.evaluate(href => {
    const link = document.createElement("a"); link.href = href; link.download = "expenses.csv"; document.body.append(link); link.click(); link.remove();
  }, `/money/export?from=${day}&to=${day}`);
  const download = await downloadPromise;
  expect(await download.failure()).toBeNull();
  const path = await download.path();
  if (!path) throw new Error("CSV download is missing.");
  const csv = await readFile(path, "utf8");
  expect(csv).toContain("amount_minor,amount_mad");
  expect(csv).toContain("1250,12.50");
  expect(csv).toContain("E2E owner A coffee");
  expect(csv).not.toContain("E2E private B expense");

  const ledger = await page.request.get(`/money/export?scope=all&from=${day}&to=${day}`);
  expect(ledger.ok()).toBe(true);
  expect(ledger.headers()["x-ega-export-rows"]).toBe("1");
  expect(await ledger.text()).toContain(`${expense.id},${day},`);
  expect(await ledger.text()).not.toContain("E2E private B expense");
  const incomeOnly = await page.request.get(`/money/export?scope=all&kind=income&from=${day}&to=${day}`);
  expect(incomeOnly.headers()["x-ega-export-rows"]).toBe("0");

  await row.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit expense", exact: true });
  await edit.getByLabel("Amount (MAD)", { exact: true }).fill("15.75");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(edit).toBeHidden();
  await page.reload();
  const updated = await a.from("personal_expenses").select("amount_minor").eq("id", expense.id).single();
  expect(updated.error).toBeNull();
  expect(updated.data?.amount_minor).toBe(1575);
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete expense", exact: true }).getByRole("button", { name: "Confirm delete E2E owner A coffee", exact: true }).click();
  await expect.poll(async () => {
    const deleted = await a.from("personal_expenses").select("deleted_at").eq("id", expense.id).single();
    expect(deleted.error).toBeNull();
    return deleted.data?.deleted_at;
  }).toBeTruthy();
  // The Money page refreshes itself on focus. A reload can briefly leave two
  // server-rendered copies of the ledger in the DOM, so scope to the visible
  // unified history section and wait for one settled match before asserting.
  const emptyLedger = page
    .locator('section[aria-labelledby="money-history-heading"]')
    .getByText("No movements recorded yet.", { exact: false })
    .filter({ visible: true });
  // A refresh can briefly mount a second copy of the empty state; the durable
  // assertion is that at least one visible empty ledger settles and the row is
  // gone, before and after a reload.
  await expect(emptyLedger.first()).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(emptyLedger.first()).toBeVisible();
  await expect(row).toHaveCount(0);
  const deleted = await a.from("personal_expenses").select("deleted_at").eq("id", expense.id).single();
  expect(deleted.error).toBeNull();
  expect(deleted.data?.deleted_at).toBeTruthy();
});

test("ledger CSV refuses capped reads and returns one snapshot during another write", async ({ page, owners }) => {
  const { default: postgres } = await import("postgres");
  const { readLocalEnvironment } = await import("../../../scripts/e2e/local-env.cjs");
  const env = readLocalEnvironment();
  const sql = postgres(env.DATABASE_URL, { max: 1, onnotice: () => {} });
  const day = "2026-11-05";
  const exportUrl = `/money/export?scope=all&from=${day}&to=${day}`;
  const ownerId = owners.ownerA.id;
  await signInPwaOwner(page, owners.ownerA, "/money?tab=ledger");

  try {
    const marker = await sql`SELECT id FROM e2e_private.run`;
    expect(marker.map(({ id }) => id)).toEqual([env.E2E_RUN_ID]);
    const inserted = await sql`
      INSERT INTO personal_expenses (
        owner_user_id, kind, direction, booking_date, amount_minor, currency, merchant,
        idempotency_key, create_fingerprint
      )
      SELECT ${ownerId}, 'income', 'in', ${day}::date, 1001, 'MAD', 'Snapshot income',
        'e2e-snapshot-' || n, repeat('a', 64)
      FROM generate_series(1, 4) AS n
      RETURNING id`;
    const ids = inserted.map(({ id }) => String(id)).sort();

    // Lower the cap only on the authenticated PostgREST connection for this
    // disposable project. A 413 must contain an error and no downloadable CSV.
    await sql`ALTER ROLE authenticator SET pgrst.db_max_rows = '2'`;
    try {
      await sql`NOTIFY pgrst, 'reload config'`;
      await expect.poll(async () => (await page.request.get(exportUrl)).status()).toBe(413);
      const response = await page.request.get(exportUrl);
      expect(response.headers()["content-disposition"]).toBeUndefined();
      expect(await response.json()).toMatchObject({ maxRows: 50_000 });
    } finally {
      await sql`ALTER ROLE authenticator RESET pgrst.db_max_rows`;
      await sql`NOTIFY pgrst, 'reload config'`;
    }

    async function readSnapshot() {
      const response = await page.request.get(exportUrl);
      expect(response.ok()).toBe(true);
      const lines = (await response.text()).trim().split(/\r?\n/).slice(1);
      expect(response.headers()["x-ega-export-rows"]).toBe(String(lines.length));
      return lines.map((line) => {
        const [id, , , kind, direction, amount] = line.split(",");
        expect([kind, direction]).toEqual(["income", "in"]);
        return { id, amount };
      });
    }

    await expect.poll(async () => (await page.request.get(exportUrl)).status()).toBe(200);
    const before = ids.map((id) => ({ id, amount: "1001" }));
    expect(await readSnapshot()).toEqual(before);

    // Read while a separate transaction has changed both the values and count.
    // The request must observe the old committed set until that transaction ends.
    await sql.begin(async (tx) => {
      await tx`UPDATE personal_expenses
        SET amount_minor = 2002, version = version + 1, updated_at = now()
        WHERE owner_user_id = ${ownerId} AND id <> ${ids[0]}`;
      await tx`UPDATE personal_expenses
        SET deleted_at = now(), version = version + 1, updated_at = now()
        WHERE owner_user_id = ${ownerId} AND id = ${ids[0]}`;
      expect(await readSnapshot()).toEqual(before);
    });
    expect(await readSnapshot()).toEqual(ids.slice(1).map((id) => ({ id, amount: "2002" })));
  } finally {
    await sql.end({ timeout: 5 });
  }
});

test("Money recurring pay and undo update the full ledger export", async ({ page, owners }) => {
  await signInPwaOwner(page, owners.ownerA, "/money/recurring?type=bill");
  await expect(page.getByRole("navigation", { name: "Money sections" })
    .getByRole("link", { name: "Recurring", exact: true })).toHaveAttribute("aria-current", "page");
  const create = page.locator("#obligation-create-heading").locator("..");
  const name = "E2E recurring electricity";
  const date = await create.getByLabel("Due date", { exact: true }).inputValue();
  const url = `/money/export?scope=all&kind=expense&from=${date}&to=${date}`;
  await create.getByLabel("Description", { exact: true }).fill(name);
  await create.getByLabel("Amount (MAD)", { exact: true }).fill("73.40");
  await create.getByRole("button", { name: "Record pending occurrence", exact: true }).click();
  const occurrence = page.getByRole("article").filter({ hasText: name });
  await expect(occurrence).toBeVisible();
  await occurrence.getByText("Pay this obligation", { exact: true }).click();
  const payment = occurrence.locator("details").filter({ has: page.getByText("Pay this obligation", { exact: true }) });
  await payment.getByRole("combobox", { name: "Need or want", exact: true }).selectOption("need");
  await payment.getByRole("button", { name: /^Pay / }).click();
  await expect(occurrence.getByText(/Paid by a linked canonical ledger payment/)).toBeVisible();

  const paid = await page.request.get(url);
  expect(paid.ok()).toBe(true);
  expect(paid.headers()["x-ega-export-rows"]).toBe("1");
  const [, row] = (await paid.text()).trim().split(/\r?\n/);
  const fields = row.split(",");
  expect([fields[1], fields[3], fields[4], fields[5], fields[10], fields[12], fields[13]])
    .toEqual([date, "expense", "out", "7340", "need", "false", "fixed"]);

  await occurrence.getByRole("button", { name: "Undo this payment", exact: true }).click();
  await expect(occurrence.getByText("Pay this obligation", { exact: true })).toBeVisible();
  const undone = await page.request.get(url);
  expect(undone.ok()).toBe(true);
  expect(undone.headers()["x-ega-export-rows"]).toBe("0");
});

test("shutdown check-in and routine evidence persist through a reload", async ({ page, owners }) => {
  await signInPwaOwner(page, owners.ownerA, "/today");
  // /shutdown is retired; the check-in form now lives in Today's Finish day surface.
  await page.goto("/today?finishDay=1#finish-day");
  await page.getByLabel("What closed out today?").fill("E2E shipped a verified outcome");
  await page.getByLabel("Personal time (minutes, optional)").fill("45");
  await page.getByLabel("Run (minutes)", { exact: true }).fill("25");
  await page.getByRole("checkbox", { name: "Run completed", exact: true }).check();
  await page.getByRole("button", { name: "Save check-in", exact: true }).click();
  await expect(page.getByText("Check-in saved for your day.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("What closed out today?")).toHaveValue("E2E shipped a verified outcome");
  await expect(page.getByLabel("Run (minutes)", { exact: true })).toHaveValue("25");
  await expect(page.getByRole("checkbox", { name: "Run completed", exact: true })).toBeChecked();
  const a = await ownerClient(owners.ownerA);
  const stored = await a.from("daily_checkins").select("outcomes,routine");
  expect(stored.error).toBeNull();
  expect(stored.data).toHaveLength(1);
  expect(stored.data?.[0].outcomes).toBe("E2E shipped a verified outcome");
  expect(stored.data?.[0].routine).toMatchObject({ runMinutes: 25, runCompleted: true });
  await page.goto("/review");
  await expect(page.getByRole("region", { name: "Routine evidence" })).toContainText(/Runs 1\/\d+ \(25m recorded\)/);
});

test("notification read state and channel preference survive reload", async ({ page, owners }) => {
  await setUnreadNotificationsForOwner(owners.ownerA, 1);
  await signInPwaOwner(page, owners.ownerA, "/today");

  const bell = page
    .locator(".workspace-topbar")
    .getByRole("button", { name: /^Notifications/ });
  await bell.click();
  await expect(page.getByText("E2E PWA baseline reminder", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Mark all read", exact: true }).click();
  await expect(page.getByText("You are caught up.", { exact: true })).toBeVisible();

  await page.goto("/settings?tab=preferences");
  const preference = page.locator("form").filter({ has: page.locator('input[name="notificationType"][value="task_reminder"]') });
  await preference.getByRole("checkbox", { name: "Email", exact: true }).uncheck();
  await preference.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Notification preferences saved.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(preference.getByRole("checkbox", { name: "Email", exact: true })).not.toBeChecked();
  const a = await ownerClient(owners.ownerA);
  const notification = await a.from("notifications").select("read_at").eq("title", "E2E PWA baseline reminder").single();
  expect(notification.error).toBeNull();
  expect(notification.data?.read_at).toBeTruthy();
});

test("Money rollover resets selected period choices and retains savings acceptance", async ({ page, owners }) => {
  const { default: postgres } = await import("postgres");
  const { readLocalEnvironment } = await import("../../../scripts/e2e/local-env.cjs");
  const env = readLocalEnvironment();
  const sql = postgres(env.DATABASE_URL, { max: 1, onnotice: () => {} });
  const periods: string[] = [];
  try {
    const marker = await sql`SELECT id FROM e2e_private.run`;
    expect(marker).toHaveLength(1);
    expect(marker[0].id).toBe(env.E2E_RUN_ID);
    for (const [index, date] of ["2026-11-01", "2026-11-10"].entries()) {
      const period = await sql.begin(async tx => {
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT set_config('request.jwt.claim.sub', ${owners.ownerA.id}, true)`;
        await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: owners.ownerA.id, role: "authenticated", aud: "authenticated" })}, true)`;
        return tx`SELECT (p).id AS id FROM (SELECT public.money_create_period(
          ${date}::date, ${date}::date, 'Africa/Casablanca', ${date}::date,
          'initialized', 68900, ${date}::date, ${"a".repeat(64)},
          ${sql.json({ opening: { source: "user_entered", recordedAt: "2026-11-01T00:00:00.000Z", cutoffDate: date, evidence: null, note: null, corrections: [] } })},
          ${sql.json({ savingsTargetMinor: 12000, emergencyTargetMinor: 3000 })}, now()) AS p) created`;
      });
      const id: string = period[0].id;
      periods.push(id);
      await sql`UPDATE public.money_day_start_baselines SET policy_version_id = (SELECT id FROM public.money_policy_versions WHERE owner_user_id = ${owners.ownerA.id} AND period_id = ${id} ORDER BY version DESC LIMIT 1), availability = 'available', unavailable_reason = NULL, cash_minor = 68900, commitments_minor = 0, savings_target_minor = 12000, savings_funded_minor = 0, emergency_target_minor = 3000, emergency_used_minor = 0, inputs = '{"setupComplete":true}'::jsonb WHERE owner_user_id = ${owners.ownerA.id} AND period_id = ${id} AND date = ${date}::date`;
      await sql`UPDATE public.money_periods SET day_start_setup_completed = true, version = version + 1, updated_at = now() WHERE id = ${id} AND owner_user_id = ${owners.ownerA.id}`;
      await sql.begin(async tx => {
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT set_config('request.jwt.claim.sub', ${owners.ownerA.id}, true)`;
        await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: owners.ownerA.id, role: "authenticated", aud: "authenticated" })}, true)`;
        await tx`SELECT public.money_close_day(${id}::uuid, (SELECT version FROM public.money_periods WHERE id = ${id}), ${date}::date, 'CLOSED', ${`750e8400-e29b-41d4-a716-44665544001${index}`}::uuid, ${String(index + 1).repeat(64)}, ARRAY[]::uuid[], '2026-11-30T20:00:00Z'::timestamptz)`;
      });
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
  await signInPwaOwner(page, owners.ownerA, `/money?tab=plan&periodId=${periods[0]}`);
  await waitForClientHydration(page, "#rollover-start-date");
  const start = page.getByLabel("Successor start date (required)");
  await expect(start).toHaveValue("2026-11-02");
  await start.fill("2026-11-05");
  await page.getByLabel("New savings target (MAD)").fill("999");
  await page.getByRole("link", { name: "2026-11-10–2026-11-10" }).click();
  await waitForClientHydration(page, "#rollover-start-date");
  await expect(start).toHaveValue("2026-11-11");
  await expect(page.getByLabel("New savings target (MAD)")).toHaveValue("");
  await start.fill("2026-11-12");
  await page.getByLabel("Successor end date (required)").fill("2026-11-30");
  await page.getByLabel("New savings target (MAD)").fill("25");
  await page.getByLabel("New emergency target (MAD)").fill("12.50");
  const note = page.getByLabel("Accept closing, restatement or savings differences (retained as provenance)");
  const submit = page.getByRole("button", { name: "Roll over to 2026-11-12" });
  const owner = await ownerClient(owners.ownerA);
  await note.fill("Savings shortfall reviewed");
  await submit.click();
  await expect(page.getByRole("form", { name: "Period rollover" }).getByRole("alert")).toHaveText("1 day between 2026-11-10 and 2026-11-12 would belong to no period. Start on 2026-11-11 or explicitly allow the uncovered days.");
  const afterGap = await owner.from("money_period_rollovers").select("id").eq("source_period_id", periods[1]);
  expect(afterGap.error).toBeNull();
  expect(afterGap.data).toEqual([]);
  await expect(note).toHaveValue("Savings shortfall reviewed");
  await expect(page.getByLabel("New savings target (MAD)")).toHaveValue("25");
  await expect(page.getByLabel("New emergency target (MAD)")).toHaveValue("12.50");
  const allowGap = page.getByLabel("Allow untracked days between the finished period and the successor");
  await allowGap.check();
  await note.clear();
  await submit.click();
  await expect(page.getByRole("form", { name: "Period rollover" }).getByRole("alert")).toContainText("Resolve or explicitly accept the savings target difference before rollover.");
  const afterSavings = await owner.from("money_period_rollovers").select("id").eq("source_period_id", periods[1]);
  expect(afterSavings.error).toBeNull();
  expect(afterSavings.data).toEqual([]);
  await expect(allowGap).toBeChecked();
  await expect(page.getByLabel("New savings target (MAD)")).toHaveValue("25");
  await expect(page.getByLabel("New emergency target (MAD)")).toHaveValue("12.50");
  await note.fill("Savings shortfall reviewed");
  await page.getByRole("button", { name: "Roll over to 2026-11-12" }).click();
  await expect.poll(async () => {
    const result = await owner.from("money_period_rollovers").select("successor_period_id,reconciliation_accepted_note").eq("source_period_id", periods[1]).maybeSingle();
    return result.data;
  }).toMatchObject({ reconciliation_accepted_note: "Savings shortfall reviewed" });
  const receipt = await owner.from("money_period_rollovers").select("successor_period_id,reconciliation_accepted_note").eq("source_period_id", periods[1]).single();
  expect(receipt.error).toBeNull();
  if (!receipt.data) throw new Error("Rollover receipt was not persisted.");
  const successor = await owner.from("money_periods").select("start_date,end_date,settings").eq("id", receipt.data.successor_period_id).single();
  expect(successor.error).toBeNull();
  expect(successor.data).toMatchObject({ start_date: "2026-11-12", end_date: "2026-11-30", settings: { savingsTargetMinor: 2500, emergencyTargetMinor: 1250 } });
  await page.reload();
  const persisted = await owner.from("money_period_rollovers").select("reconciliation_accepted_note").eq("source_period_id", periods[1]).single();
  expect(persisted.data).toEqual({ reconciliation_accepted_note: "Savings shortfall reviewed" });
});

test("weekly routine projects without writes and a finished session preserves its task", async ({ page, owners }) => {
  const a = await ownerClient(owners.ownerA);
  const b = await ownerClient(owners.ownerB);
  const taskTitle = "E2E routine task";
  const blockTitle = "E2E core session";
  const project = await a.from("projects").select("id").single();
  expect(project.error).toBeNull();
  if (!project.data) throw new Error("Project fixture was not created.");
  const task = await a.from("tasks").insert({ project_id: project.data.id, title: taskTitle, status: "todo" })
    .select("id").single();
  expect(task.error).toBeNull();
  if (!task.data) throw new Error("Task fixture was not created.");
  const taskId = task.data.id;

  await page.clock.install();
  await signInPwaOwner(page, owners.ownerA, "/settings");
  await page.getByRole("link", { name: "Preferences", exact: true }).click();
  const addRoutine = page.getByText("Add routine block", { exact: true });
  await expect(addRoutine).toBeVisible();
  await addRoutine.click();
  const routine = page.locator("details").filter({ has: page.getByRole("button", { name: "Add block", exact: true }) });
  await routine.getByRole("textbox", { name: "Title", exact: true }).fill(blockTitle);
  for (const weekday of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
    await routine.getByRole("checkbox", { name: weekday, exact: true }).check();
  }
  await routine.getByLabel("Starts", { exact: true }).fill("00:00");
  await routine.getByLabel("Ends", { exact: true }).fill("23:59");
  await routine.getByLabel("Budget (minutes)", { exact: true }).fill("1");
  await routine.getByRole("button", { name: "Add block", exact: true }).click();
  await expect(page.getByText(new RegExp(blockTitle))).toBeVisible();

  await page.goto("/today");
  const now = page.getByTestId("today-now");
  const start = now.getByRole("button", { name: "Start session", exact: true });
  const railStart = page.getByRole("complementary", { name: "Schedule", exact: true })
    .getByRole("button", { name: "Start", exact: true });
  await expect(start.or(railStart)).toBeVisible();
  const projected = await a.from("daily_work_blocks").select("id");
  expect(projected.error).toBeNull();
  expect(projected.data).toEqual([]);
  await start.or(railStart).click();
  await expect.poll(async () => {
    const result = await a.from("daily_work_blocks").select("status").maybeSingle();
    return result.data?.status;
  }).toBe("active");
  await expect(now.getByRole("heading", { name: blockTitle })).toBeVisible();
  await expect(now.getByRole("button", { name: "Start session", exact: true })).toHaveCount(0);
  const active = await a.from("daily_work_blocks").select("id,status").single();
  expect(active.error).toBeNull();
  expect(active.data?.status).toBe("active");
  const openBeforeExplicitStart = await a.from("task_sessions").select("id").is("ended_at", null);
  expect(openBeforeExplicitStart.error).toBeNull();
  expect(openBeforeExplicitStart.data).toEqual([]);

  await now.getByRole("button", { name: "Add an existing task to this session" }).click();
  const taskSearch = page.getByRole("textbox", { name: "Search existing tasks" });
  await taskSearch.fill(taskTitle);
  await page.locator("form").filter({ has: taskSearch }).getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("option", { name: taskTitle, exact: true }).click();
  await expect.poll(async () => {
    const membership = await a.from("daily_work_block_tasks").select("daily_work_block_id")
      .eq("task_id", taskId).maybeSingle();
    return membership.data?.daily_work_block_id;
  }).toBe(active.data?.id);
  const startTimer = now.getByRole("button", { name: "Start timer", exact: true });
  await expect(startTimer).toBeVisible();
  await startTimer.click();
  const stopAndFinish = now.getByRole("button", { name: "Stop timer and finish", exact: true });
  await expect(stopAndFinish).toBeVisible();
  const attributed = await a.from("task_sessions").select("work_block_id,task_id").is("ended_at", null).single();
  expect(attributed.error).toBeNull();
  expect(attributed.data).toEqual({ work_block_id: active.data?.id, task_id: task.data.id });
  const hiddenMembership = await b.from("daily_work_block_tasks").select("id").eq("task_id", task.data.id);
  expect(hiddenMembership.error).toBeNull();
  expect(hiddenMembership.data).toEqual([]);

  await page.clock.fastForward(61_000);
  await expect(now.getByText("Budget reached", { exact: true })).toBeVisible();
  await now.getByRole("button", { name: "Continue anyway", exact: true }).click();
  await expect(now.getByText("Budget reached", { exact: true })).toHaveCount(0);
  await expect(stopAndFinish).toBeVisible();
  await stopAndFinish.click();
  const objectives = page.getByTestId("today-weekly-objectives");
  await objectives.locator("summary").click();
  await expect(objectives.getByText("1 day completed", { exact: true })).toBeVisible();
  const unchanged = await a.from("tasks").select("status,planned_for_date").eq("id", task.data.id).single();
  expect(unchanged.error).toBeNull();
  expect(unchanged.data).toEqual({ status: "todo", planned_for_date: null });
});
