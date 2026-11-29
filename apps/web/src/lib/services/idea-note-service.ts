import { createHash } from "node:crypto";

import { createClient } from "@/lib/supabase/server";
import type { Tables, TablesUpdate } from "@/lib/supabase/database.types";
import {
  DEFAULT_IDEA_NOTE_TYPE,
  type IdeaNotePriority,
  type IdeaNoteStatus,
  type IdeaNoteType,
  type ManualIdeaNoteStatus,
  IDEA_NOTE_PRIORITIES,
  MANUAL_IDEA_NOTE_STATUSES,
  IDEA_NOTE_TYPES,
  isManualIdeaNoteStatus,
  isIdeaNoteType,
  normalizeIdeaNotePriority,
  normalizeOptionalProjectId,
  parseIdeaNoteTags,
  validateManualIdeaNoteStatus,
  validateIdeaNoteType,
} from "@/lib/idea-note-domain";

function sha256HexWeb(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function deterministicInboxIdWeb(ownerId: string, key: string): string {
  const input = `${ownerId}:${String(key).trim()}:inbox`;
  const hash = sha256HexWeb(input);
  const hex = hash.slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function computeFingerprintWeb(input: {
  title: string;
  body: string | null;
  projectId: string | null;
  tags: string[];
  type: string;
}): string {
  const payload = {
    title: String(input.title ?? "").trim(),
    body: input.body != null ? String(input.body).trim() || null : null,
    projectId: input.projectId ?? null,
    tags: [...(input.tags ?? [])].sort(),
    kind: String(input.type ?? DEFAULT_IDEA_NOTE_TYPE).trim(),
  };
  return sha256HexWeb(JSON.stringify(payload));
}

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

export type IdeaNote = Pick<
  Tables<"idea_notes">,
  | "id"
  | "title"
  | "body"
  | "status"
  | "type"
  | "project_id"
  | "priority"
  | "tags"
  | "created_at"
  | "updated_at"
> & {
  projects?: Pick<Tables<"projects">, "name"> | null;
};

export { DEFAULT_IDEA_NOTE_TYPE, IDEA_NOTE_PRIORITIES, IDEA_NOTE_TYPES };
export { MANUAL_IDEA_NOTE_STATUSES };

export type IdeaNoteProjectOption = Pick<Tables<"projects">, "id" | "name">;
export type IdeaNoteListView = "active" | "archived" | "all";
export type IdeaNoteListFilters = {
  view?: IdeaNoteListView;
  search?: string;
  type?: IdeaNoteType | "all" | string;
  status?: ManualIdeaNoteStatus | "all" | string;
  project?: string | "none" | "all";
  priority?: IdeaNotePriority | "none" | "all" | string;
  tag?: string;
};

const ACTIVE_IDEA_NOTE_STATUSES = ["inbox", "reviewing", "planned"] as const satisfies readonly IdeaNoteStatus[];
const ALL_VISIBLE_IDEA_NOTE_STATUSES = [
  ...ACTIVE_IDEA_NOTE_STATUSES,
  "archived",
] as const satisfies readonly IdeaNoteStatus[];
const IDEA_NOTE_LIST_VIEWS = ["active", "archived", "all"] as const satisfies readonly IdeaNoteListView[];

export type CreateIdeaNoteInput = {
  title: unknown;
  body?: unknown;
  type?: unknown;
  projectId?: unknown;
  priority?: unknown;
  tagsInput?: unknown;
  tags?: unknown;
  idempotencyKey?: unknown;
};

export type UpdateIdeaNoteInput = CreateIdeaNoteInput & {
  id: unknown;
  status: unknown;
};

export type IdeaNoteMutationResult =
  | {
      errorMessage: null;
      data: IdeaNote | null;
    }
  | {
      errorMessage: string;
      data: null;
    };

export type CreateIdeaNoteResult = IdeaNoteMutationResult;
export type UpdateIdeaNoteResult = IdeaNoteMutationResult;
export type ArchiveIdeaNoteResult = IdeaNoteMutationResult;
export type RestoreIdeaNoteResult = IdeaNoteMutationResult;

async function resolveSupabaseClient(supabase?: SupabaseServerClient) {
  if (supabase) {
    return supabase;
  }

  return createClient();
}

async function getAuthenticatedUserId(supabase: SupabaseServerClient): Promise<string | null> {
  if (!("auth" in supabase) || typeof (supabase as unknown as { auth?: { getUser?: () => unknown } }).auth?.getUser !== "function") {
    return null;
  }
  try {
    const { data, error } = await (supabase as unknown as { auth: { getUser: () => Promise<{ data: { user?: { id?: string } } | null; error: unknown }> } }).auth.getUser();
    if (error) return null;
    return (data as unknown as { user?: { id?: string } } | null)?.user?.id ?? null;
  } catch {
    return null;
  }
}

export function normalizeIdeaNoteInput(input: CreateIdeaNoteInput) {
  const title = String(input.title ?? "").trim();
  const body = String(input.body ?? "").trim();
  const type = validateIdeaNoteType(input.type);
  const projectId = normalizeOptionalProjectId(input.projectId);
  const rawPriority = String(input.priority ?? "").trim();
  const priority = normalizeIdeaNotePriority(input.priority);
  let tags: string[];

  try {
    tags = parseIdeaNoteTags(input.tags ?? input.tagsInput ?? "");
  } catch (error) {
    return {
      title,
      body: body.length > 0 ? body : null,
      type,
      projectId,
      priority,
      tags: [],
      errorMessage: error instanceof Error ? error.message : "Tags are invalid.",
    };
  }

  return {
    title,
    body: body.length > 0 ? body : null,
    type,
    projectId,
    priority,
    tags,
    errorMessage:
      type === null
        ? "Choose a valid idea type."
        : projectId === ""
          ? "Project is invalid."
          : rawPriority && priority === null
            ? "Choose a valid priority."
            : null,
  };
}

function normalizeIdeaNoteId(value: unknown) {
  const id = String(value ?? "").trim();
  return {
    id,
    errorMessage: id ? null : "Idea is required.",
  };
}

function normalizeIdeaNoteListView(value: unknown): IdeaNoteListView {
  const normalized = String(value ?? "").trim().toLowerCase();
  return IDEA_NOTE_LIST_VIEWS.includes(normalized as IdeaNoteListView)
    ? (normalized as IdeaNoteListView)
    : "active";
}

function escapePostgrestPattern(value: string) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function normalizeIdeaNoteListFilters(filters?: IdeaNoteListFilters): Required<IdeaNoteListFilters> {
  const search = String(filters?.search ?? "").trim();
  const type = String(filters?.type ?? "").trim().toLowerCase();
  const status = String(filters?.status ?? "").trim().toLowerCase();
  const project = String(filters?.project ?? "").trim();
  const projectId = normalizeOptionalProjectId(project);
  const priority = String(filters?.priority ?? "").trim().toLowerCase();
  let parsedTags: string[] = [];

  try {
    parsedTags = parseIdeaNoteTags(filters?.tag ?? "");
  } catch {
    parsedTags = [];
  }

  return {
    view: normalizeIdeaNoteListView(filters?.view),
    search,
    type: type && type !== "all" && isIdeaNoteType(type) ? type : "all",
    status: status && status !== "all" && isManualIdeaNoteStatus(status) ? status : "all",
    project: project === "none" ? "none" : projectId || "all",
    priority:
      priority && priority !== "all" && priority !== "none"
        ? normalizeIdeaNotePriority(priority) ?? "all"
        : priority === "none"
          ? "none"
          : "all",
    tag: parsedTags[0] ?? "",
  };
}

async function ensureProjectVisible(
  supabase: SupabaseServerClient,
  projectId: string | null,
): Promise<string | null> {
  if (!projectId) return null;

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .maybeSingle();

  if (projectError || !project) {
    return "Selected project is unavailable.";
  }

  return null;
}

export async function createIdeaNote(
  input: CreateIdeaNoteInput,
  options?: { supabase?: SupabaseServerClient; idempotencyKey?: unknown },
): Promise<CreateIdeaNoteResult> {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const normalized = normalizeIdeaNoteInput(input);

  if (!normalized.title) {
    return {
      errorMessage: "Title is required.",
      data: null,
    };
  }

  if (normalized.errorMessage) {
    return {
      errorMessage: normalized.errorMessage,
      data: null,
    };
  }

  const rawIdempotency = String(input.idempotencyKey ?? options?.idempotencyKey ?? "").trim();
  let idempotencyKey: string | null = null;
  let fingerprint: string | null = null;
  let deterministicId: string | null = null;
  if (rawIdempotency) {
    if (rawIdempotency.length > 128) {
      return { errorMessage: "Idempotency key is too long.", data: null };
    }
    if (/[\0-\x1f\x7f]/.test(rawIdempotency)) {
      return { errorMessage: "Idempotency key is invalid.", data: null };
    }
    idempotencyKey = rawIdempotency;
    // Compute fingerprint early for compare (needs normalized fields)
    fingerprint = computeFingerprintWeb({
      title: normalized.title,
      body: normalized.body,
      projectId: normalized.projectId || null,
      tags: normalized.tags,
      type: normalized.type ?? DEFAULT_IDEA_NOTE_TYPE,
    });
    const ownerIdForLookup = await getAuthenticatedUserId(supabase);
    if (ownerIdForLookup) deterministicId = deterministicInboxIdWeb(ownerIdForLookup, idempotencyKey);
    // Check for existing mapping with fingerprint comparison (first-write-wins with payload check)
    const existingLookup = (supabase as unknown as { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { eq: (k2: string, v2: string) => { maybeSingle: () => Promise<{ data: unknown; error: unknown }> }; maybeSingle: () => Promise<{ data: unknown; error: unknown }> } } } }).from("inbox_idempotency_keys").select("inbox_item_id, fingerprint").eq("key", idempotencyKey);
    const { data: existingKeyRow, error: existingKeyError } = await (ownerIdForLookup
      ? existingLookup.eq("owner_user_id", ownerIdForLookup)
      : existingLookup
    ).maybeSingle();
    if (existingKeyError) {
      // best-effort: if lookup fails, proceed to create (will attempt insert dedup)
    } else if (existingKeyRow) {
      const storedFp = String((existingKeyRow as unknown as { fingerprint?: string | null })?.fingerprint ?? "") || null;
      if (storedFp && fingerprint && storedFp !== fingerprint) {
        return { errorMessage: "Idempotency key conflict: payload differs from original request.", data: null };
      }
      const inboxItemId = String(((existingKeyRow as unknown as { inbox_item_id?: string; inboxItemId?: string })?.inbox_item_id ?? (existingKeyRow as unknown as { inbox_item_id?: string; inboxItemId?: string })?.inboxItemId ?? ""));
      if (inboxItemId) {
        const { data: existingNote, error: existingNoteError } = await supabase
          .from("idea_notes")
          .select(
            "id, title, body, status, type, project_id, priority, tags, created_at, updated_at, projects(name)",
          )
          .eq("id", inboxItemId)
          .maybeSingle();
        if (!existingNoteError && existingNote) {
          return { errorMessage: null, data: existingNote as IdeaNote };
        }
      }
    }
  }

  const projectError = await ensureProjectVisible(supabase, normalized.projectId || null);
  if (projectError) {
    return {
      errorMessage: projectError,
      data: null,
    };
  }

  if (!fingerprint && idempotencyKey) {
    fingerprint = computeFingerprintWeb({
      title: normalized.title,
      body: normalized.body,
      projectId: normalized.projectId || null,
      tags: normalized.tags,
      type: normalized.type ?? DEFAULT_IDEA_NOTE_TYPE,
    });
  }
  if (!deterministicId && idempotencyKey) {
    const ownerId = await getAuthenticatedUserId(supabase);
    if (ownerId) deterministicId = deterministicInboxIdWeb(ownerId, idempotencyKey);
  }

  const row: Record<string, unknown> = {
    title: normalized.title,
    body: normalized.body,
    status: "inbox",
    type: normalized.type ?? DEFAULT_IDEA_NOTE_TYPE,
    project_id: normalized.projectId || null,
    priority: normalized.priority,
    tags: normalized.tags,
  };
  if (deterministicId) (row as Record<string, unknown>).id = deterministicId;

  const { data, error } = await (supabase as unknown as { from: (t: string) => { insert: (r: unknown) => { select: (c: string) => { single: () => Promise<{ data: unknown; error: unknown }> } } } }).from("idea_notes").insert(row).select(
      "id, title, body, status, type, project_id, priority, tags, created_at, updated_at, projects(name)",
    ).single();

  if (error) {
    const code = String((error as unknown as { code?: string })?.code ?? "");
    const msg = String((error as unknown as { message?: string })?.message ?? "");
    const isDuplicate = code.includes("23505") || /duplicate|unique/i.test(msg);
    if (isDuplicate && idempotencyKey) {
      const ownerIdForDup = await getAuthenticatedUserId(supabase);
      const dupLookup = (supabase as unknown as { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { eq: (k2: string, v2: string) => { maybeSingle: () => Promise<{ data: unknown; error: unknown }> }; maybeSingle: () => Promise<{ data: unknown; error: unknown }> } } } }).from("inbox_idempotency_keys").select("inbox_item_id, fingerprint").eq("key", idempotencyKey);
      const { data: dupRow } = await (ownerIdForDup ? dupLookup.eq("owner_user_id", ownerIdForDup) : dupLookup).maybeSingle();
      const storedFp = String((dupRow as unknown as { fingerprint?: string | null })?.fingerprint ?? "") || null;
      if (storedFp && fingerprint && storedFp !== fingerprint) {
        return { errorMessage: "Idempotency key conflict: payload differs from original request.", data: null };
      }
      const dupId = String((dupRow as unknown as { inbox_item_id?: string })?.inbox_item_id ?? "");
      if (dupId) {
        const { data: dupNote } = await supabase
          .from("idea_notes")
          .select(
            "id, title, body, status, type, project_id, priority, tags, created_at, updated_at, projects(name)",
          )
          .eq("id", dupId)
          .maybeSingle();
        if (dupNote) return { errorMessage: null, data: dupNote as IdeaNote };
      }
      if (deterministicId) {
        const { data: byId } = await supabase.from("idea_notes").select(
          "id, title, body, status, type, project_id, priority, tags, created_at, updated_at, projects(name)",
        ).eq("id", deterministicId).maybeSingle();
        if (byId) return { errorMessage: null, data: byId as IdeaNote };
      }
      return { errorMessage: "Idempotency key conflict: payload differs from original request.", data: null };
    }
    return {
      errorMessage: "Unable to create idea right now.",
      data: null,
    };
  }

  if (idempotencyKey) {
    const ownerIdForInsert = await getAuthenticatedUserId(supabase);
    const insertPayload: Record<string, unknown> = {
      key: idempotencyKey,
      inbox_item_id: (data as unknown as { id: string }).id,
    };
    if (ownerIdForInsert) insertPayload.owner_user_id = ownerIdForInsert;
    if (fingerprint) insertPayload.fingerprint = fingerprint;
    const { error: linkError } = await (supabase as unknown as { from: (t: string) => { insert: (p: unknown) => Promise<{ error: unknown }> } }).from("inbox_idempotency_keys").insert(insertPayload);
    if (linkError) {
      const isDuplicate =
        String((linkError as unknown as { code?: string })?.code ?? "").includes("23505") ||
        /duplicate|unique/i.test(String((linkError as unknown as { message?: string })?.message ?? ""));
      if (isDuplicate) {
        const dupLookup = (supabase as unknown as { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { eq: (k2: string, v2: string) => { maybeSingle: () => Promise<{ data: unknown; error: unknown }> }; maybeSingle: () => Promise<{ data: unknown; error: unknown }> } } } }).from("inbox_idempotency_keys").select("inbox_item_id, fingerprint").eq("key", idempotencyKey);
        const { data: dupRow } = await (ownerIdForInsert ? dupLookup.eq("owner_user_id", ownerIdForInsert) : dupLookup).maybeSingle();
        const storedFp = String((dupRow as unknown as { fingerprint?: string | null })?.fingerprint ?? "") || null;
        if (storedFp && fingerprint && storedFp !== fingerprint) {
          try {
            await (supabase as unknown as { from: (t: string) => { delete: () => { eq: (k: string, v: string) => Promise<unknown> } } }).from("idea_notes").delete().eq("id", (data as unknown as { id: string }).id);
          } catch {}
          return { errorMessage: "Idempotency key conflict: payload differs from original request.", data: null };
        }
        const dupId = String((dupRow as unknown as { inbox_item_id?: string })?.inbox_item_id ?? "");
        if (dupId) {
          const { data: dupNote } = await supabase
            .from("idea_notes")
            .select(
              "id, title, body, status, type, project_id, priority, tags, created_at, updated_at, projects(name)",
            )
            .eq("id", dupId)
            .maybeSingle();
          if (dupNote) {
            // Cleanup duplicate we just created to avoid orphan
            if ((data as unknown as { id: string }).id !== dupId) {
              try {
                await (supabase as unknown as { from: (t: string) => { delete: () => { eq: (k: string, v: string) => Promise<unknown> } } }).from("idea_notes").delete().eq("id", (data as unknown as { id: string }).id);
              } catch {}
            }
            return { errorMessage: null, data: dupNote as IdeaNote };
          }
        }
      } else {
        // Non-duplicate mapping failure: cleanup orphan and return error (parity with data-access)
        try {
          await (supabase as unknown as { from: (t: string) => { delete: () => { eq: (k: string, v: string) => Promise<unknown> } } }).from("idea_notes").delete().eq("id", (data as unknown as { id: string }).id);
        } catch {}
        return { errorMessage: "Unable to create idea right now.", data: null };
      }
    }
  }

  return {
    errorMessage: null,
    data: data as IdeaNote,
  };
}

export async function updateIdeaNote(
  input: UpdateIdeaNoteInput,
  options?: { supabase?: SupabaseServerClient },
): Promise<UpdateIdeaNoteResult> {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const normalizedId = normalizeIdeaNoteId(input.id);
  const normalized = normalizeIdeaNoteInput(input);
  const statusResult = validateManualIdeaNoteStatus(input.status);

  if (normalizedId.errorMessage) {
    return {
      errorMessage: normalizedId.errorMessage,
      data: null,
    };
  }

  if (!normalized.title) {
    return {
      errorMessage: "Title is required.",
      data: null,
    };
  }

  if (normalized.errorMessage) {
    return {
      errorMessage: normalized.errorMessage,
      data: null,
    };
  }

  if (statusResult.status === null) {
    return {
      errorMessage: statusResult.errorMessage,
      data: null,
    };
  }

  const projectError = await ensureProjectVisible(supabase, normalized.projectId || null);
  if (projectError) {
    return {
      errorMessage: projectError,
      data: null,
    };
  }

  const row = {
    title: normalized.title,
    body: normalized.body,
    status: statusResult.status,
    type: normalized.type ?? DEFAULT_IDEA_NOTE_TYPE,
    project_id: normalized.projectId || null,
    priority: normalized.priority,
    tags: normalized.tags,
    updated_at: new Date().toISOString(),
  } satisfies TablesUpdate<"idea_notes">;

  const { data, error } = await supabase
    .from("idea_notes")
    .update(row)
    .eq("id", normalizedId.id)
    .select(
      "id, title, body, status, type, project_id, priority, tags, created_at, updated_at, projects(name)",
    )
    .maybeSingle();

  if (error) {
    return {
      errorMessage: "Unable to update idea right now.",
      data: null,
    };
  }

  if (!data) {
    return {
      errorMessage: "Idea is unavailable.",
      data: null,
    };
  }

  return {
    errorMessage: null,
    data: data as IdeaNote,
  };
}

async function updateIdeaNoteStatus(
  idInput: unknown,
  status: "archived" | "inbox",
  errorMessage: string,
  options?: { supabase?: SupabaseServerClient; expectedUpdatedAt?: string },
): Promise<IdeaNoteMutationResult> {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const normalizedId = normalizeIdeaNoteId(idInput);

  if (normalizedId.errorMessage) {
    return {
      errorMessage: normalizedId.errorMessage,
      data: null,
    };
  }

  const row = {
    status,
    updated_at: new Date().toISOString(),
  } satisfies TablesUpdate<"idea_notes">;

  let request = supabase
    .from("idea_notes")
    .update(row)
    .eq("id", normalizedId.id);
  if (options?.expectedUpdatedAt) {
    request = request.eq("updated_at", options.expectedUpdatedAt).eq("status", "inbox");
  }
  const { data, error } = await request.select(
      "id, title, body, status, type, project_id, priority, tags, created_at, updated_at, projects(name)",
    )
    .maybeSingle();

  if (error) {
    return {
      errorMessage,
      data: null,
    };
  }

  if (!data) {
    return {
      errorMessage: "Idea is unavailable.",
      data: null,
    };
  }

  return {
    errorMessage: null,
    data: data as IdeaNote,
  };
}

export async function archiveIdeaNote(
  id: unknown,
  options?: { supabase?: SupabaseServerClient; expectedUpdatedAt?: string },
): Promise<ArchiveIdeaNoteResult> {
  return updateIdeaNoteStatus(id, "archived", "Unable to archive idea right now.", options);
}

export async function restoreIdeaNote(
  id: unknown,
  options?: { supabase?: SupabaseServerClient },
): Promise<RestoreIdeaNoteResult> {
  return updateIdeaNoteStatus(id, "inbox", "Unable to restore idea right now.", options);
}

export async function getActiveIdeaNoteCount() {
  const supabase = await resolveSupabaseClient();
  const result = await supabase.from("idea_notes").select("id", { count: "exact", head: true })
    .in("status", [...ACTIVE_IDEA_NOTE_STATUSES]);
  if (result.error || result.count === null) throw new Error("Unable to count captured ideas.");
  return result.count;
}

export async function getIdeaInboxNotes(options?: {
  supabase?: SupabaseServerClient;
  view?: IdeaNoteListView;
  filters?: IdeaNoteListFilters;
}): Promise<IdeaNote[]> {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const filters = normalizeIdeaNoteListFilters({ ...options?.filters, view: options?.filters?.view ?? options?.view });
  const view = filters.view;
  let query = supabase
    .from("idea_notes")
    .select(
      "id, title, body, status, type, project_id, priority, tags, created_at, updated_at, projects(name)",
    );

  if (view === "archived") {
    query = query.eq("status", "archived");
  } else if (view === "all") {
    query = query.in("status", [...ALL_VISIBLE_IDEA_NOTE_STATUSES]);
  } else {
    query = query.in("status", [...ACTIVE_IDEA_NOTE_STATUSES]);
  }

  if (filters.search) {
    const pattern = `%${escapePostgrestPattern(filters.search)}%`;
    query = query.or(`title.ilike.${pattern},body.ilike.${pattern}`);
  }

  if (filters.type !== "all") {
    query = query.eq("type", filters.type);
  }

  if (filters.status !== "all") {
    query = query.eq("status", filters.status);
  }

  if (filters.project === "none") {
    query = query.is("project_id", null);
  } else if (filters.project !== "all") {
    query = query.eq("project_id", filters.project);
  }

  if (filters.priority === "none") {
    query = query.is("priority", null);
  } else if (filters.priority !== "all") {
    query = query.eq("priority", filters.priority);
  }

  if (filters.tag) {
    query = query.contains("tags", [filters.tag]);
  }

  const { data, error } = await query.order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to load ideas: ${error.message}`);
  }

  return (data ?? []) as IdeaNote[];
}

export async function getIdeaNoteProjectOptions(options?: {
  supabase?: SupabaseServerClient;
}): Promise<IdeaNoteProjectOption[]> {
  const supabase = await resolveSupabaseClient(options?.supabase);
  const { data, error } = await supabase
    .from("projects")
    .select("id, name")
    .order("name", { ascending: true });

  if (error) {
    throw new Error(`Failed to load projects: ${error.message}`);
  }

  return data ?? [];
}
