import type { SupabaseClient } from "@supabase/supabase-js";

import { excludeArchivedAncestry, loadArchivedAncestorScope } from "@ega/data-access";

import type { McpDatabase } from "@/lib/mcp/mcp-database.types";
import { escapeMcpSearchPattern } from "@/lib/mcp/read-repository";

export const MCP_WORKSPACE_SEARCH_SCOPES = ["all", "tasks", "projects", "goals", "quick_notes"] as const;
export type McpWorkspaceSearchScope = (typeof MCP_WORKSPACE_SEARCH_SCOPES)[number];

export type McpWorkspaceSearchInput = {
  query: string;
  scope?: McpWorkspaceSearchScope;
  limitPerKind?: number;
};

export type McpSearchKind = "tasks" | "projects" | "goals" | "quickNotes";

export type McpWorkspaceSearchResults = {
  query: string;
  scope: McpWorkspaceSearchScope;
  tasks: Array<{ id: string; title: string; status: string; projectName: string | null }>;
  projects: Array<{ id: string; name: string; slug: string | null }>;
  goals: Array<{ id: string; title: string }>;
  quickNotes: Array<{ id: string; title: string; status: string }>;
  counts: { tasks: number; projects: number; goals: number; quickNotes: number; total: number };
};

function normalizeLimit(value: number | undefined): number {
  const limit = value ?? 10;
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) {
    throw new Error("MCP search limitPerKind must be between 1 and 25.");
  }
  return limit;
}

/**
 * Owner-scoped active-workspace search mirroring
 * `searchWorkspace` in `../services/workspace-search-service.ts`: PostgREST
 * ILIKE wildcards escaped, archived rows and archived ancestry excluded.
 *
 * `allowedKinds` is the fine-grained permission boundary computed by the
 * handler: kinds outside the set are never queried, so a partial grant can
 * never leak unauthorized entity kinds.
 */
export async function searchMcpWorkspace(
  client: SupabaseClient<McpDatabase>,
  ownerUserId: string,
  input: McpWorkspaceSearchInput,
  allowedKinds: ReadonlySet<McpSearchKind>,
): Promise<McpWorkspaceSearchResults> {
  const query = input.query.trim();
  const scope = input.scope ?? "all";
  const limit = normalizeLimit(input.limitPerKind);
  const pattern = `%${escapeMcpSearchPattern(query)}%`;

  const wants = (kind: McpSearchKind) => allowedKinds.has(kind);

  const ancestorScope =
    wants("tasks") || wants("goals") || wants("quickNotes")
      ? await loadArchivedAncestorScope(client as never, ownerUserId)
      : { ok: true as const, value: { projectIds: [] as string[], goalIds: [] as string[] } };
  if (!ancestorScope.ok) {
    throw new Error("Failed to load EGA search scope.");
  }

  const [tasksResult, projectsResult, goalsResult, quickNotesResult] = await Promise.all([
    wants("tasks")
      ? (() => {
          const base = client
            .from("tasks")
            .select("id, title, status, projects(name)")
            .eq("owner_user_id", ownerUserId)
            .is("archived_at", null);
          const filtered = excludeArchivedAncestry(base as never, ancestorScope.value) as unknown as typeof base;
          return filtered
            .ilike("title", pattern)
            .order("updated_at", { ascending: false })
            .limit(limit);
        })()
      : Promise.resolve({ data: [], error: null }),
    wants("projects")
      ? client
          .from("projects")
          .select("id, name, slug")
          .eq("owner_user_id", ownerUserId)
          .is("archived_at", null)
          .ilike("name", pattern)
          .order("updated_at", { ascending: false })
          .limit(limit)
      : Promise.resolve({ data: [], error: null }),
    wants("goals")
      ? (() => {
          let goalsQuery = client
            .from("goals")
            .select("id, title")
            .eq("owner_user_id", ownerUserId)
            .is("archived_at", null);

          // A goal inside an archived project is not active work either.
          if (ancestorScope.value.projectIds.length > 0) {
            goalsQuery = goalsQuery.not(
              "project_id",
              "in",
              `(${ancestorScope.value.projectIds.join(",")})`,
            );
          }

          return goalsQuery
            .ilike("title", pattern)
            .order("created_at", { ascending: false })
            .limit(limit);
        })()
      : Promise.resolve({ data: [], error: null }),
    wants("quickNotes")
      ? (() => {
          let notesQuery = (client as unknown as SupabaseClient)
            .from("idea_notes")
            .select("id, title, status")
            .eq("owner_user_id", ownerUserId)
            .in("status", ["inbox", "reviewing", "planned"]);

          if (ancestorScope.value.projectIds.length > 0) {
            notesQuery = notesQuery.or(
              `project_id.is.null,project_id.not.in.(${ancestorScope.value.projectIds.join(",")})`,
            );
          }

          return notesQuery
            .ilike("title", pattern)
            .order("updated_at", { ascending: false })
            .limit(limit);
        })()
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (tasksResult.error) throw new Error("Failed to load EGA tasks.");
  if (projectsResult.error) throw new Error("Failed to load EGA projects.");
  if (goalsResult.error) throw new Error("Failed to load EGA goals.");
  if (quickNotesResult.error) throw new Error("Failed to load EGA quick notes.");

  const tasks = ((tasksResult.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    title: String(row.title),
    status: String(row.status),
    projectName: (() => {
      const projects = row.projects as { name?: unknown } | Array<{ name?: unknown }> | null;
      const first = Array.isArray(projects) ? projects[0] : projects;
      return typeof first?.name === "string" ? first.name : null;
    })(),
  }));
  const projects = ((projectsResult.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    slug: typeof row.slug === "string" ? row.slug : null,
  }));
  const goals = ((goalsResult.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    title: String(row.title),
  }));
  const quickNotes = ((quickNotesResult.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    title: String(row.title),
    status: String(row.status),
  }));

  return {
    query,
    scope,
    tasks,
    projects,
    goals,
    quickNotes,
    counts: {
      tasks: tasks.length,
      projects: projects.length,
      goals: goals.length,
      quickNotes: quickNotes.length,
      total: tasks.length + projects.length + goals.length + quickNotes.length,
    },
  };
}
