-- Task session handoff note (#449).
--
-- A short, optional owner-authored note recorded when a timer stops, so the
-- next resume can show "where you left off". This is additive metadata on the
-- existing session row, not a second timer or history store:
--   * nullable with no default, so existing rows and stopped-without-note
--     sessions are unchanged;
--   * no RLS change, because `task_sessions` already has owner-scoped policies
--     and this column is owner data on those same rows;
--   * the application trims the value and caps it at 500 characters before
--     writing; the column stays `text` because the business limit lives with
--     the validating service rather than at the persistence boundary.
--
-- Rollout: apply before deploying code that reads/writes `handoff_note`.
-- Rollback: stop writing the column; it may remain in place safely.
ALTER TABLE "public"."task_sessions"
  ADD COLUMN IF NOT EXISTS "handoff_note" text;
