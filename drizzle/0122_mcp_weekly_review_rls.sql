-- Add scoped MCP access to week_reviews; existing direct-user policies, including DELETE, remain.
CREATE POLICY week_reviews_mcp_select ON public.week_reviews
FOR SELECT TO authenticated
USING (owner_user_id = (SELECT auth.uid()) AND private.has_active_mcp_permission('tasks.read'));
--> statement-breakpoint
CREATE POLICY week_reviews_mcp_insert ON public.week_reviews
FOR INSERT TO authenticated
WITH CHECK (owner_user_id = (SELECT auth.uid()) AND private.has_active_mcp_permission('tasks.update'));
--> statement-breakpoint
CREATE POLICY week_reviews_mcp_update ON public.week_reviews
FOR UPDATE TO authenticated
USING (owner_user_id = (SELECT auth.uid()) AND private.has_active_mcp_permission('tasks.update'))
WITH CHECK (owner_user_id = (SELECT auth.uid()) AND private.has_active_mcp_permission('tasks.update'));
