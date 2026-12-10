-- MCP Work analytics reads task_status_events for historical completions.
-- Replace the single direct-user SELECT policy with one owner-scoped policy
-- that also admits an active tasks.read MCP grant. Still exactly one SELECT
-- policy and zero write policies (append-only ledger); public.areas policies
-- are intentionally untouched.
DROP POLICY IF EXISTS "task_status_events_direct_user_select" ON public.task_status_events;
--> statement-breakpoint
CREATE POLICY "task_status_events_owner_or_mcp_select" ON public.task_status_events FOR SELECT TO authenticated USING (owner_user_id = (SELECT auth.uid()) AND (((SELECT auth.jwt()) ->> 'client_id') IS NULL OR private.has_active_mcp_permission('tasks.read')));
