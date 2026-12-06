-- Analytics foundation: owner-scoped task_sessions lookups by start time.
-- Additive index only; standard (non-concurrent) creation keeps the migration
-- runnable inside Drizzle's transactional migration runner.
CREATE INDEX IF NOT EXISTS task_sessions_owner_started_at_idx
  ON public.task_sessions (owner_user_id, started_at DESC);
