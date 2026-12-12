-- Forward-only fixes for the MCP Calendar sync RPCs introduced in 0121.
-- 0121 is already applied in production; this migration replaces the affected
-- functions and re-creates the single UPDATE trigger with the corrected rules.
--
-- Fixes:
--   * All-day tasks (planned_for_date, no timed window) must enqueue an upsert
--     instead of a delete when Calendar settings change or timed fields clear.
--   * Updating planned_for_date through MCP must also reach Calendar.
--   * Single-task retry must re-enqueue a failed delete even when the failure
--     was recorded only on a run item (or the job row was already coalesced)
--     and the mapping is no longer active.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION private.mcp_enqueue_calendar_task(p_task_id uuid, p_delete boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner_id uuid := (SELECT auth.uid());
  settings public.calendar_integration_settings%ROWTYPE;
  mapping public.calendar_event_mappings%ROWTYPE;
  previous_job public.calendar_sync_jobs%ROWTYPE;
  destination text;
  subject text;
  email text;
  calendar text;
  task_event text;
  event text;
  gen integer;
  event_exists boolean := false;
BEGIN
  SELECT * INTO settings FROM public.calendar_integration_settings WHERE owner_user_id = owner_id AND provider = 'google';
  subject := nullif(btrim(settings.google_account_subject), '');
  email := nullif(lower(btrim(settings.google_account_email)), '');
  calendar := coalesce(nullif(btrim(settings.calendar_id), ''), 'primary');
  destination := coalesce(subject, email) || '|' || calendar;
  IF settings.connected_at IS NULL OR settings.disconnected_at IS NOT NULL THEN
    RETURN jsonb_build_object('queued', false, 'reason', 'disconnected');
  END IF;
  IF settings.reconnect_required_at IS NOT NULL OR nullif(settings.refresh_token_encrypted, '') IS NULL OR destination IS NULL OR coalesce(subject, email) = 'unknown-account' THEN
    RETURN jsonb_build_object('queued', false, 'reason', 'needs_reconnect');
  END IF;
  -- Serialize retries and reschedules for this owner task, including first mapping creation.
  SELECT calendar_event_id INTO task_event FROM public.tasks WHERE id = p_task_id AND owner_user_id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO mapping FROM public.calendar_event_mappings WHERE owner_user_id = owner_id AND task_id = p_task_id AND destination_key = destination;
  IF p_delete THEN
    -- Deleting an event that no mapping or job can name must not fail a retry:
    -- fall back to the event id the task recorded (including legacy links) and
    -- to any previous job that knows the event, even a settled 'succeeded'
    -- row whose outcome was a failed delete.
    IF mapping.status = 'active' THEN
      event := coalesce(mapping.event_id, task_event); gen := mapping.generation; event_exists := true;
      IF event IS NULL THEN RETURN jsonb_build_object('queued', false, 'reason', 'no_event'); END IF;
    ELSE
      SELECT * INTO previous_job FROM public.calendar_sync_jobs
        WHERE owner_user_id = owner_id AND task_id = p_task_id AND destination_key = destination AND queue_version = 2
          AND (calendar_event_id IS NOT NULL OR status IN ('pending', 'processing', 'failed'))
        ORDER BY updated_at DESC, id DESC LIMIT 1;
      event := coalesce(previous_job.calendar_event_id, mapping.event_id, task_event);
      IF event IS NULL THEN RETURN jsonb_build_object('queued', false, 'reason', 'no_event'); END IF;
      gen := coalesce(previous_job.generation, mapping.generation, 1);
      event_exists := true;
    END IF;
  ELSIF mapping.status = 'active' THEN
    event := mapping.event_id; gen := mapping.generation; event_exists := true;
  ELSE
    SELECT * INTO previous_job FROM public.calendar_sync_jobs WHERE owner_user_id = owner_id AND task_id = p_task_id AND destination_key = destination AND queue_version = 2 AND status IN ('pending', 'processing', 'failed') AND generation > coalesce(mapping.generation, 0) ORDER BY generation DESC, updated_at DESC LIMIT 1;
    gen := coalesce(previous_job.generation, mapping.generation + 1, 1);
    event := coalesce(previous_job.calendar_event_id, 'ega' || left(encode(sha256(convert_to('ega-house-calendar-event-v1|' || owner_id || '|' || p_task_id || '|' || destination || '|' || gen, 'UTF8')), 'hex'), 48));
    event_exists := coalesce(previous_job.event_exists, false);
  END IF;
  PERFORM public.calendar_sync_enqueue_job(owner_id, p_task_id, event, CASE WHEN p_delete THEN 'delete' ELSE 'upsert' END, destination, subject, email, calendar, gen, event_exists, now());
  UPDATE public.tasks SET calendar_sync_status = 'pending', calendar_sync_failure_reason = NULL WHERE id = p_task_id AND owner_user_id = owner_id;
  RETURN jsonb_build_object('queued', true, 'taskId', p_task_id, 'eventId', event, 'generation', gen, 'operation', CASE WHEN p_delete THEN 'delete' ELSE 'upsert' END);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION private.mcp_enqueue_calendar_task(uuid, boolean) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mcp_retry_calendar_sync(p_task_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner_id uuid := (SELECT auth.uid());
  task_row record;
  status_json jsonb;
  queued jsonb := '[]'::jsonb;
BEGIN
  IF owner_id IS NULL OR (((SELECT auth.jwt()) ->> 'client_id') IS NOT NULL AND NOT private.has_active_mcp_permission('tasks.update')) THEN
    RAISE EXCEPTION 'Calendar update permission required' USING ERRCODE = '42501';
  END IF;
  -- Do not require tasks.read for a write-only grant.
  IF NOT EXISTS(SELECT 1 FROM public.calendar_integration_settings WHERE owner_user_id = owner_id AND provider = 'google' AND connected_at IS NOT NULL AND disconnected_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'disconnected');
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.calendar_integration_settings WHERE owner_user_id = owner_id AND provider = 'google' AND reconnect_required_at IS NULL AND nullif(refresh_token_encrypted, '') IS NOT NULL AND coalesce(nullif(btrim(google_account_subject), ''), nullif(lower(btrim(google_account_email)), '')) IS NOT NULL AND coalesce(nullif(btrim(google_account_subject), ''), nullif(lower(btrim(google_account_email)), '')) <> 'unknown-account') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'needs_reconnect');
  END IF;
  IF p_task_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.tasks WHERE owner_user_id = owner_id AND id = p_task_id) THEN RAISE EXCEPTION 'Task not found' USING ERRCODE = 'P0002'; END IF;
  FOR task_row IN
    SELECT t.id, NOT coalesce((t.archived_at IS NULL AND t.completed_at IS NULL
      AND t.status NOT IN ('done', 'canceled') AND t.calendar_sync_enabled
      AND ((t.scheduled_start_at IS NOT NULL AND t.scheduled_end_at > t.scheduled_start_at)
        OR t.planned_for_date IS NOT NULL)), false) AS should_delete
    FROM public.tasks t
    JOIN public.calendar_integration_settings s ON s.owner_user_id = owner_id AND s.provider = 'google'
    CROSS JOIN LATERAL (SELECT coalesce(nullif(btrim(s.google_account_subject), ''),
      nullif(lower(btrim(s.google_account_email)), '')) || '|' || coalesce(nullif(btrim(s.calendar_id), ''), 'primary') AS key) d
    LEFT JOIN public.calendar_event_mappings m ON m.owner_user_id = owner_id AND m.task_id = t.id AND m.destination_key = d.key
    LEFT JOIN LATERAL (SELECT job.status, job.outcome, job.updated_at FROM public.calendar_sync_jobs job
      WHERE job.owner_user_id = owner_id AND job.task_id = t.id AND job.destination_key = d.key AND job.queue_version = 2
      ORDER BY job.updated_at DESC, job.id DESC LIMIT 1) j ON true
    LEFT JOIN LATERAL (SELECT item.outcome, item.updated_at FROM public.calendar_sync_run_items item
      JOIN public.calendar_sync_runs r ON r.id = item.run_id AND r.owner_user_id = owner_id AND r.destination_key = d.key
      WHERE item.owner_user_id = owner_id AND item.task_id = t.id
      ORDER BY item.updated_at DESC, item.id DESC LIMIT 1) i ON true
    WHERE t.owner_user_id = owner_id AND (p_task_id IS NULL OR t.id = p_task_id)
      -- Bulk retry skips work already queued; old failed history cannot starve later tasks.
      AND (p_task_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.calendar_sync_jobs pending
        WHERE pending.owner_user_id = owner_id AND pending.task_id = t.id AND pending.destination_key = d.key
          AND pending.queue_version = 2 AND pending.status IN ('pending', 'processing')))
      AND (
        -- Single-task retry: an eligible task is re-queued; a task that should
        -- have its event removed is retried when it has any recorded failure or
        -- still-visible event evidence (active mapping / recorded event id).
        (p_task_id IS NOT NULL AND (
          (t.archived_at IS NULL AND t.completed_at IS NULL
            AND t.status NOT IN ('done', 'canceled') AND t.calendar_sync_enabled
            AND ((t.scheduled_start_at IS NOT NULL AND t.scheduled_end_at > t.scheduled_start_at)
              OR t.planned_for_date IS NOT NULL))
          OR j.status = 'failed' OR j.outcome = 'failed' OR i.outcome = 'failed'
          OR t.calendar_sync_status = 'failed'
          OR m.status = 'active' OR t.calendar_event_id IS NOT NULL))
        -- Bulk retry keeps the failure-history guard so resolved work is skipped.
        OR (p_task_id IS NULL AND (
          (j.status = 'failed' AND (m.last_synced_at IS NULL OR j.updated_at > m.last_synced_at))
          OR (i.outcome = 'failed' AND (m.last_synced_at IS NULL OR i.updated_at > m.last_synced_at))))
      )
    ORDER BY t.updated_at DESC, t.id LIMIT 50
  LOOP
    status_json := private.mcp_enqueue_calendar_task(task_row.id, task_row.should_delete);
    IF status_json ->> 'queued' = 'true' THEN
      queued := queued || jsonb_build_array(status_json);
    END IF;
  END LOOP;
  IF p_task_id IS NOT NULL AND jsonb_array_length(queued) = 0 THEN RETURN jsonb_build_object('ok', false, 'reason', 'task_ineligible'); END IF;
  RETURN jsonb_build_object('ok', true, 'queued', queued);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.mcp_retry_calendar_sync(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_retry_calendar_sync(uuid) TO authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION private.enqueue_mcp_updated_task_calendar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  should_delete boolean;
BEGIN
  IF ((SELECT auth.jwt()) ->> 'client_id') IS NULL THEN RETURN NULL; END IF;
  IF NEW.owner_user_id IS DISTINCT FROM (SELECT auth.uid()) OR NOT private.has_active_mcp_permission('tasks.update') THEN
    RAISE EXCEPTION 'Calendar update permission required' USING ERRCODE = '42501';
  END IF;
  -- Same eligibility rule as mcp_retry_calendar_sync: an all-day task with
  -- planned_for_date keeps its event, so clearing times is an upsert, not a delete.
  should_delete := NOT coalesce((NEW.archived_at IS NULL AND NEW.completed_at IS NULL
    AND NEW.status NOT IN ('done', 'canceled') AND NEW.calendar_sync_enabled
    AND ((NEW.scheduled_start_at IS NOT NULL AND NEW.scheduled_end_at > NEW.scheduled_start_at)
      OR NEW.planned_for_date IS NOT NULL)), false);
  PERFORM private.mcp_enqueue_calendar_task(NEW.id, should_delete);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION private.enqueue_mcp_updated_task_calendar() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
DROP TRIGGER IF EXISTS enqueue_mcp_updated_task_calendar ON public.tasks;
--> statement-breakpoint
CREATE TRIGGER enqueue_mcp_updated_task_calendar AFTER UPDATE ON public.tasks FOR EACH ROW
WHEN (OLD.scheduled_start_at IS DISTINCT FROM NEW.scheduled_start_at OR OLD.scheduled_end_at IS DISTINCT FROM NEW.scheduled_end_at OR OLD.planned_for_date IS DISTINCT FROM NEW.planned_for_date OR OLD.calendar_sync_enabled IS DISTINCT FROM NEW.calendar_sync_enabled OR OLD.calendar_reminder_minutes IS DISTINCT FROM NEW.calendar_reminder_minutes)
EXECUTE FUNCTION private.enqueue_mcp_updated_task_calendar();
