import type {
  AuthenticatedActor,
  ExecutionEvidenceRepository,
  ExecutionEvidenceSessionRow,
  ExecutionEvidenceWindow,
  RepositoryResult,
} from "@ega/application";
import type { SupabaseClient } from "@supabase/supabase-js";

import { sanitizeSupabaseError } from "../supabase/errors";

function isValidWindowIso(value: unknown): boolean {
  if (typeof value !== "string" || value.length === 0) return false;
  // Strict UTC ISO with `Z`, no commas/spaces that could break PostgREST `or` filter.
  // Canonical windows from @ega/domain are always `YYYY-MM-DDTHH:mm:ss.sssZ`.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms);
}

type Row = Record<string, unknown>;

/**
 * Canonical Supabase implementation of ExecutionEvidenceRepository.
 * Owner-scoped and bounded to the explicit window — never reads across
 * owners and never widens the window implicitly.
 */
export class SupabaseExecutionEvidenceRepository implements ExecutionEvidenceRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async listSessionsForWindow(
    actor: AuthenticatedActor,
    window: ExecutionEvidenceWindow,
    options: Readonly<{ limit?: number | null; includeWorkBlocks?: boolean }> = {},
  ): Promise<RepositoryResult<ExecutionEvidenceSessionRow[]>> {
    const limit = options.limit ?? 2000;

    // Hardened PostgREST OR filter — validate window ISOs to prevent injection via
    // window.startIso (Audit 1 C3). window.startIso comes from canonical Time Context (domain)
    // but we defend at the repository boundary. Strict ISO validation ensures no `,` or
    // PostgREST control characters can be injected via string interpolation inside `or()`.
    const startValid = isValidWindowIso(window.startIso);
    const endValid = isValidWindowIso(window.endIso);
    if (!startValid || !endValid) {
      return { ok: false, error: { code: "unknown" } };
    }
    const safeStartIso = window.startIso;
    const attributionColumns = options.includeWorkBlocks
      ? ", work_block_id, block:daily_work_blocks!task_sessions_work_block_owner_fk(title, area_id, area:areas!daily_work_blocks_area_owner_fk(name))"
      : "";
    const buildQuery = () => this.supabase
      .from("task_sessions")
      .select(
        `id, task_id, started_at, ended_at, duration_seconds, tasks(id, title, project_id, goal_id, estimate_minutes, projects(id, name, slug), goals(id, title))${attributionColumns}`,
      )
      .eq("owner_user_id", actor.userId)
      .lt("started_at", window.endIso)
      .or(`ended_at.is.null,ended_at.gte.${safeStartIso}`)
      .order("started_at", { ascending: true })
      .order("task_id", { ascending: true })
      .order("id", { ascending: true });

    const rows: Row[] = [];
    if (options.limit === null) {
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const page = await buildQuery().range(offset, offset + pageSize - 1);
        if (page.error) return { ok: false, error: sanitizeSupabaseError(page.error) };
        const pageRows = (page.data ?? []) as unknown as Row[];
        rows.push(...pageRows);
        if (pageRows.length < pageSize) break;
      }
    } else {
      const result = await buildQuery().limit(limit);
      if (result.error) return { ok: false, error: sanitizeSupabaseError(result.error) };
      rows.push(...((result.data ?? []) as unknown as Row[]));
    }

    const mapped: ExecutionEvidenceSessionRow[] = rows.map((row) => {
      const tasks = row.tasks as
        | {
            id?: string | null;
            title?: string | null;
            project_id?: string | null;
            goal_id?: string | null;
            estimate_minutes?: number | null;
            projects?: { id?: string | null; name?: string | null; slug?: string | null } | null;
            goals?: { id?: string | null; title?: string | null } | null;
          }
        | null
        | undefined;

      const block = row.block as { title: string; area_id: string | null; area: { name: string } | null } | null | undefined;
      return {
        ...(options.includeWorkBlocks ? {
          work_block_id: typeof row.work_block_id === "string" ? row.work_block_id : null,
          workBlock: block ? { title: block.title, areaId: block.area_id, areaName: block.area?.name ?? null } : null,
        } : {}),
        id: row.id !== undefined && row.id !== null ? String(row.id) : undefined,
        task_id: String(row.task_id),
        started_at: String(row.started_at),
        ended_at: row.ended_at === null || row.ended_at === undefined ? null : String(row.ended_at),
        duration_seconds:
          typeof row.duration_seconds === "number" ? (row.duration_seconds as number) : null,
        tasks: tasks ?? null,
      };
    });

    return { ok: true, value: mapped };
  }
}
