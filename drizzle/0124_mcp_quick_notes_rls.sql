-- MCP Quick Notes access on idea_notes (saved inbox items); the existing
-- direct-user policies from 0056, including DELETE, are preserved unchanged.
-- MCP tokens may only select/insert/update their own notes with the matching
-- active permission. DELETE remains direct-user-only.
CREATE POLICY idea_notes_mcp_select ON public.idea_notes
FOR SELECT TO authenticated
USING (owner_user_id = (SELECT auth.uid()) AND private.has_active_mcp_permission('tasks.read'));
--> statement-breakpoint
CREATE POLICY idea_notes_mcp_insert ON public.idea_notes
FOR INSERT TO authenticated
WITH CHECK (owner_user_id = (SELECT auth.uid()) AND private.has_active_mcp_permission('tasks.create'));
--> statement-breakpoint
CREATE POLICY idea_notes_mcp_update ON public.idea_notes
FOR UPDATE TO authenticated
USING (owner_user_id = (SELECT auth.uid()) AND private.has_active_mcp_permission('tasks.update'))
WITH CHECK (owner_user_id = (SELECT auth.uid()) AND private.has_active_mcp_permission('tasks.update'));
--> statement-breakpoint
-- Inbox fast-capture idempotency keys: explicit MCP policies gated by
-- tasks.create so createInboxItem with an idempotency key works cleanly under
-- MCP RLS (the pre-existing owner policies from 0047 remain in place).
CREATE POLICY inbox_idempotency_keys_mcp_select ON public.inbox_idempotency_keys
FOR SELECT TO authenticated
USING (owner_user_id = (SELECT auth.uid()) AND private.has_active_mcp_permission('tasks.create'));
--> statement-breakpoint
CREATE POLICY inbox_idempotency_keys_mcp_insert ON public.inbox_idempotency_keys
FOR INSERT TO authenticated
WITH CHECK (owner_user_id = (SELECT auth.uid()) AND private.has_active_mcp_permission('tasks.create'));
