"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  createAuthenticatedActor,
  createObligation,
  createObligationTemplate,
  generateObligations,
  transitionObligation,
  updateObligation,
  updateObligationTemplate,
} from "@ega/application";
import { SupabaseMoneyPeriodRepository, SupabaseObligationRepository } from "@ega/data-access";
import type { ObligationKind, ObligationState } from "@ega/domain/obligations";

import { parseMadAmountToMinor } from "@/lib/money/money-amount";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/services/auth-service";

/**
 * MONEY-06 web actions for bills and subscriptions.
 *
 * Every action derives the owner from the verified session; no form value can
 * select an owner. The same application use cases back the MCP tools, so there
 * is one lifecycle and one calculation. Scheduling, editing or cancelling never
 * posts a cash movement — only the (MONEY-07) atomic payment path does.
 */

const RECURRING_PATH = "/money/recurring";
const RECURRING_TYPES = ["bill", "subscription"] as const;

/** Accept only the canonical recurring route, preserving an optional type filter. */
function returnPath(raw: FormDataEntryValue | null): string {
  const value = typeof raw === "string" ? raw : "";
  const [path, query = ""] = value.split("?");
  if (path !== RECURRING_PATH) return RECURRING_PATH;
  const type = new URLSearchParams(query).get("type");
  return (RECURRING_TYPES as readonly string[]).includes(type ?? "")
    ? `${RECURRING_PATH}?type=${type}`
    : RECURRING_PATH;
}

function withParams(path: string, params: Record<string, string>): string {
  const [base, query = ""] = path.split("?");
  const search = new URLSearchParams(query);
  for (const [key, value] of Object.entries(params)) search.set(key, value);
  return `${base}?${search.toString()}`;
}

function text(formData: FormData, field: string): string {
  const value = formData.get(field);
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(formData: FormData, field: string): string | null {
  const value = text(formData, field);
  return value === "" ? null : value;
}

function succeed(
  path: string,
  notice: string,
  options: Readonly<{ offset?: string }> = {},
): never {
  revalidatePath("/money");
  revalidatePath(RECURRING_PATH);
  const params: Record<string, string> = { notice };
  if (options.offset) params.offset = options.offset;
  redirect(withParams(path, params));
}

function fail(path: string, message: string): never {
  redirect(withParams(path, { error: message }));
}

async function repositoryAndActor() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/money/recurring");
  const client = await createClient();
  return {
    actor: createAuthenticatedActor(user.id),
    client,
    repository: new SupabaseObligationRepository(client),
  };
}

export async function createObligationFormAction(
  formData: FormData,
): Promise<void> {
  const path = returnPath(formData.get("returnTo"));
  const amount = parseMadAmountToMinor(text(formData, "amount"));
  if (!amount.ok) return fail(path, amount.error);

  const { actor, client, repository } = await repositoryAndActor();
  const kind = text(formData, "kind") as ObligationKind;
  const purpose = text(formData, "purpose");
  const countsInDaily = text(formData, "countsInDaily");
  const needVsWant = text(formData, "needVsWant");
  const category = text(formData, "category");
  const templateId = optionalText(formData, "templateId");

  const dueDate = optionalText(formData, "dueDate");
  let periodStart = optionalText(formData, "periodStart");
  let periodEnd = optionalText(formData, "periodEnd");
  if (dueDate === null && periodStart === null && periodEnd === null) {
    const tracking = await new SupabaseMoneyPeriodRepository(client).findTracking(actor);
    if (!tracking.ok) return fail(path, "Unable to load the tracking Money period.");
    if (!tracking.value) return fail(path, "Choose a planning period for the undated bill.");
    ({ startDate: periodStart, endDate: periodEnd } = tracking.value);
  }

  const result = await createObligation(actor, repository, {
    kind,
    description: text(formData, "description"),
    amountMinor: amount.value,
    dueDate,
    ...(periodStart ? { periodStart } : {}),
    ...(periodEnd ? { periodEnd } : {}),
    templateId: templateId ?? undefined,
    // An empty need/want stays unknown; it is requested at payment time.
    needVsWant:
      needVsWant === "need" || needVsWant === "want" ? needVsWant : null,
    ...(purpose ? { purpose: purpose as "fixed" | "flexible" | "emergency" } : {}),
    ...(countsInDaily === "true"
      ? { countsInDaily: true }
      : countsInDaily === "false"
        ? { countsInDaily: false }
        : {}),
    category: category ? (category as never) : null,
    stateEffectiveDate: text(formData, "stateEffectiveDate"),
    idempotencyKey: text(formData, "idempotencyKey"),
  });

  if (!result.ok) return fail(path, result.errorMessage);
  return succeed(
    path,
    result.data.replayed
      ? "That obligation was already recorded; showing the stored occurrence."
      : "Obligation recorded as pending. No cash movement was posted.",
  );
}

export async function updateObligationFormAction(
  formData: FormData,
): Promise<void> {
  const path = returnPath(formData.get("returnTo"));
  const amount = parseMadAmountToMinor(text(formData, "amount"));
  if (!amount.ok) return fail(path, amount.error);

  const { actor, repository } = await repositoryAndActor();
  const purpose = text(formData, "purpose");
  const countsInDaily = text(formData, "countsInDaily");
  const needVsWant = text(formData, "needVsWant");
  const category = text(formData, "category");

  const result = await updateObligation(
    actor,
    repository,
    text(formData, "obligationId"),
    {
      version: Number(text(formData, "version")),
      description: text(formData, "description"),
      amountMinor: amount.value,
      dueDate: optionalText(formData, "dueDate"),
      ...(optionalText(formData, "periodStart")
        ? { periodStart: text(formData, "periodStart") }
        : {}),
      ...(optionalText(formData, "periodEnd")
        ? { periodEnd: text(formData, "periodEnd") }
        : {}),
      needVsWant:
        needVsWant === "need" || needVsWant === "want" ? needVsWant : null,
      ...(purpose ? { purpose: purpose as "fixed" | "flexible" | "emergency" } : {}),
      ...(countsInDaily === "true"
        ? { countsInDaily: true }
        : countsInDaily === "false"
          ? { countsInDaily: false }
          : {}),
      category: category ? (category as never) : null,
    },
  );
  if (!result.ok) return fail(path, result.errorMessage);
  return succeed(path, "Obligation updated.");
}

export async function transitionObligationFormAction(
  formData: FormData,
): Promise<void> {
  const path = returnPath(formData.get("returnTo"));
  const { actor, repository } = await repositoryAndActor();
  const result = await transitionObligation(
    actor,
    repository,
    text(formData, "obligationId"),
    {
      version: Number(text(formData, "version")),
      to: text(formData, "to") as ObligationState,
      effectiveDate: text(formData, "effectiveDate"),
      reason: optionalText(formData, "reason"),
    },
  );
  if (!result.ok) return fail(path, result.errorMessage);
  const label = result.data.state.replaceAll("_", " ");
  return succeed(
    path,
    `Obligation is now ${label}. No cash movement was posted.`,
  );
}

export async function createTemplateFormAction(
  formData: FormData,
): Promise<void> {
  const path = returnPath(formData.get("returnTo"));
  const amount = parseMadAmountToMinor(text(formData, "amount"));
  if (!amount.ok) return fail(path, amount.error);

  const { actor, repository } = await repositoryAndActor();
  const cadence = text(formData, "cadence");
  const dueDayOfMonth = optionalText(formData, "dueDayOfMonth");
  const dueWeekday = optionalText(formData, "dueWeekday");
  const purpose = text(formData, "purpose");
  const countsInDaily = text(formData, "countsInDaily");
  const needVsWant = text(formData, "needVsWant");
  const category = text(formData, "category");

  const result = await createObligationTemplate(actor, repository, {
    kind: text(formData, "kind") as ObligationKind,
    description: text(formData, "description"),
    amountMinor: amount.value,
    cadence: cadence as never,
    ...(dueDayOfMonth ? { dueDayOfMonth: Number(dueDayOfMonth) } : {}),
    ...(dueWeekday ? { dueWeekday: Number(dueWeekday) } : {}),
    startDate: text(formData, "startDate"),
    endDate: optionalText(formData, "endDate"),
    needVsWant:
      needVsWant === "need" || needVsWant === "want" ? needVsWant : null,
    ...(purpose ? { purpose: purpose as "fixed" | "flexible" | "emergency" } : {}),
    ...(countsInDaily === "true"
      ? { countsInDaily: true }
      : countsInDaily === "false"
        ? { countsInDaily: false }
        : {}),
    category: category ? (category as never) : null,
    idempotencyKey: text(formData, "idempotencyKey"),
  });
  if (!result.ok) return fail(path, result.errorMessage);
  return succeed(
    path,
    "Recurring template saved. Templates never post cash; generate occurrences to schedule them.",
  );
}

export async function updateTemplateFormAction(
  formData: FormData,
): Promise<void> {
  const path = returnPath(formData.get("returnTo"));
  const { actor, repository } = await repositoryAndActor();
  const action = text(formData, "templateAction");
  const lifecycle =
    action === "archive" ? "archived" : action === "activate" ? "active" : null;

  const result = await updateObligationTemplate(
    actor,
    repository,
    text(formData, "templateId"),
    {
      version: Number(text(formData, "version")),
      ...(lifecycle ? { lifecycle } : {}),
    },
  );
  if (!result.ok) return fail(path, result.errorMessage);
  return succeed(
    path,
    lifecycle === "archived"
      ? "Template archived. Existing occurrences are unchanged."
      : "Template reactivated.",
  );
}

export async function generateObligationsFormAction(
  formData: FormData,
): Promise<void> {
  const path = returnPath(formData.get("returnTo"));
  const { actor, repository } = await repositoryAndActor();
  const result = await generateObligations(actor, repository, {
    templateId: text(formData, "templateId"),
    throughDate: text(formData, "throughDate"),
  });
  if (!result.ok) return fail(path, result.errorMessage);
  const { created, existing, truncated } = result.data;
  return succeed(
    path,
    truncated
      ? `Generated ${created} occurrence(s); ${existing} already existed. The generation cap was reached, so run it again for later periods.`
      : `Generated ${created} occurrence(s); ${existing} already existed.`,
  );
}
