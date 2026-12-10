-- MCP calendar access is sanitized and claim-bound; credentials retain direct-user RLS.
CREATE FUNCTION public.mcp_get_calendar_sync_status(p_task_id uuid DEFAULT NULL, p_only_failed boolean DEFAULT false, p_limit integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner_id uuid := (SELECT auth.uid());
  settings public.calendar_integration_settings%ROWTYPE;
  destination text;
  connected boolean;
  reconnect boolean;
  rows_json jsonb;
  run_json jsonb;
  paused_json jsonb;
BEGIN
  IF owner_id IS NULL OR (((SELECT auth.jwt()) ->> 'client_id') IS NOT NULL AND NOT private.has_active_mcp_permission('tasks.read')) THEN
    RAISE EXCEPTION 'Calendar read permission required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'Calendar status limit must be between 1 and 50' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO settings FROM public.calendar_integration_settings WHERE owner_user_id = owner_id AND provider = 'google';
  destination := coalesce(nullif(btrim(settings.google_account_subject), ''), nullif(lower(btrim(settings.google_account_email)), '')) || '|' || coalesce(nullif(btrim(settings.calendar_id), ''), 'primary');
  connected := settings.connected_at IS NOT NULL AND settings.disconnected_at IS NULL;
  reconnect := connected AND (settings.reconnect_required_at IS NOT NULL OR nullif(settings.refresh_token_encrypted, '') IS NULL OR destination IS NULL OR destination LIKE 'unknown-account|%');

  WITH summaries AS (
    SELECT r.id, r.status, r.created_at,
      jsonb_build_object('id', r.id, 'status', r.status, 'retryMode', r.retry_mode,
        'counts', public.calendar_sync_run_counts(r.id),
        'failures', coalesce((SELECT jsonb_agg(jsonb_build_object('taskId', f.task_id, 'message', 'Calendar sync failed; retry or reconnect.')) FROM public.calendar_sync_run_failures(r.id, 50) f), '[]'::jsonb),
        'lastError', CASE WHEN r.last_error IS NOT NULL THEN 'Calendar sync failed; retry or reconnect.' END,
        'hasMore', NOT r.scan_complete, 'startedAt', r.created_at, 'completedAt', r.completed_at) AS summary
    FROM public.calendar_sync_runs r WHERE r.owner_user_id = owner_id AND r.destination_key = destination
  )
  SELECT (SELECT summary FROM summaries ORDER BY created_at DESC, id DESC LIMIT 1),
    (SELECT summary FROM summaries WHERE status = 'paused' ORDER BY created_at DESC, id DESC LIMIT 1)
  INTO run_json, paused_json;

  WITH candidates AS (
    SELECT t.*, m.event_id AS mapped_event_id, m.generation AS mapped_generation, m.metadata_verified, m.last_synced_at,
      m.status AS mapping_status, j.status AS job_status, j.attempts, j.last_error AS job_error, j.updated_at AS job_updated_at,
      i.outcome, i.error_message, i.exclusion_reason AS item_exclusion, i.updated_at AS item_updated_at,
      EXISTS(SELECT 1 FROM public.calendar_event_mappings other WHERE other.owner_user_id = owner_id AND other.task_id = t.id AND other.status = 'active' AND other.destination_key IS DISTINCT FROM destination) AS other_destination
    FROM public.tasks t
    LEFT JOIN public.calendar_event_mappings m ON m.owner_user_id = owner_id AND m.task_id = t.id AND m.destination_key = destination
    LEFT JOIN LATERAL (SELECT * FROM public.calendar_sync_jobs job WHERE job.owner_user_id = owner_id AND job.task_id = t.id AND job.destination_key = destination AND job.queue_version = 2 ORDER BY job.updated_at DESC, job.id DESC LIMIT 1) j ON true
    LEFT JOIN LATERAL (SELECT item.* FROM public.calendar_sync_run_items item JOIN public.calendar_sync_runs r ON r.id = item.run_id AND r.owner_user_id = owner_id AND r.destination_key = destination WHERE item.owner_user_id = owner_id AND item.task_id = t.id ORDER BY item.updated_at DESC, item.id DESC LIMIT 1) i ON true
    WHERE t.owner_user_id = owner_id AND (p_task_id IS NULL OR t.id = p_task_id)
      AND (p_task_id IS NOT NULL OR t.scheduled_start_at IS NOT NULL OR t.planned_for_date IS NOT NULL OR m.event_id IS NOT NULL OR j.status = 'failed' OR t.calendar_sync_status = 'failed')
  ), classified AS (
    SELECT c.*, CASE WHEN archived_at IS NOT NULL THEN 'archived' WHEN completed_at IS NOT NULL OR status = 'done' THEN 'completed' WHEN status = 'canceled' THEN 'canceled' WHEN NOT calendar_sync_enabled THEN 'opted_out' END AS exclusion,
    CASE
      WHEN NOT connected OR reconnect THEN 'disconnected'
      WHEN job_status IN ('pending', 'processing') THEN 'pending'
      WHEN job_status = 'failed' AND (last_synced_at IS NULL OR job_updated_at > last_synced_at) THEN 'failed'
      WHEN outcome = 'failed' AND (last_synced_at IS NULL OR item_updated_at > last_synced_at) THEN 'failed'
      WHEN archived_at IS NOT NULL OR completed_at IS NOT NULL OR status IN ('done', 'canceled') OR NOT calendar_sync_enabled THEN 'excluded'
      WHEN mapping_status = 'active' AND NOT metadata_verified THEN 'failed'
      WHEN scheduled_start_at IS NULL AND planned_for_date IS NULL THEN 'unscheduled'
      WHEN mapping_status = 'active' AND metadata_verified THEN 'synced'
      ELSE 'pending' END AS sync_status
    FROM candidates c
  )
  SELECT coalesce(jsonb_agg(record), '[]'::jsonb) INTO rows_json FROM (
    SELECT jsonb_build_object('taskId', id, 'taskTitle', title, 'scheduledStartAt', scheduled_start_at, 'scheduledEndAt', scheduled_end_at,
      'calendarSyncEnabled', calendar_sync_enabled, 'calendarReminderMinutes', calendar_reminder_minutes,
      'linkedEventId', CASE WHEN mapping_status = 'active' THEN mapped_event_id WHEN NOT other_destination AND mapped_event_id IS NULL THEN calendar_event_id END,
      'linkedEventProvenance', CASE WHEN mapping_status = 'active' THEN 'active_mapping' WHEN NOT other_destination AND mapped_event_id IS NULL AND calendar_event_id IS NOT NULL THEN 'legacy_unverified' ELSE 'none' END,
      'destinationMismatch', other_destination OR (mapping_status = 'active' AND calendar_event_id IS NOT NULL AND calendar_event_id <> mapped_event_id),
      'generation', CASE WHEN mapping_status = 'active' THEN mapped_generation END,
      'syncStatus', sync_status,
      -- Provider diagnostics may contain credentials. Only stable, safe reasons cross this boundary.
      'failureReason', CASE WHEN sync_status = 'failed' THEN CASE WHEN mapping_status = 'active' AND NOT metadata_verified THEN 'Calendar event ownership is unverified.' ELSE 'Calendar sync failed; retry or reconnect.' END END,
      'exclusionReason', exclusion, 'lastSyncedAt', last_synced_at, 'jobStatus', job_status, 'attempts', attempts) AS record
    FROM classified WHERE NOT coalesce(p_only_failed, false) OR sync_status = 'failed'
    ORDER BY updated_at DESC, id LIMIT p_limit
  ) selected;
  RETURN jsonb_build_object('connection', jsonb_build_object('connected', connected, 'needsReconnect', reconnect,
    'accountEmail', settings.google_account_email, 'calendarId', coalesce(settings.calendar_id, 'primary'), 'destinationKey', destination),
    'run', run_json, 'pausedRun', paused_json, 'tasks', rows_json);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.mcp_get_calendar_sync_status(uuid, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_get_calendar_sync_status(uuid, boolean, integer) TO authenticated;
--> statement-breakpoint
-- Internal helper: caller must verify the claim, permission and task eligibility.
CREATE FUNCTION private.mcp_enqueue_calendar_task(p_task_id uuid, p_delete boolean DEFAULT false)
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
  PERFORM 1 FROM public.tasks WHERE id = p_task_id AND owner_user_id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO mapping FROM public.calendar_event_mappings WHERE owner_user_id = owner_id AND task_id = p_task_id AND destination_key = destination;
  IF p_delete AND (mapping.id IS NULL OR mapping.status <> 'active') THEN
    -- An in-flight upsert must also be superseded, using exactly its identity.
    SELECT * INTO previous_job FROM public.calendar_sync_jobs WHERE owner_user_id = owner_id AND task_id = p_task_id AND destination_key = destination AND queue_version = 2 AND status IN ('pending', 'processing', 'failed') ORDER BY generation DESC, updated_at DESC LIMIT 1;
    IF previous_job.id IS NULL THEN RETURN jsonb_build_object('queued', false, 'reason', 'no_event'); END IF;
  END IF;
  IF mapping.status = 'active' THEN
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
CREATE FUNCTION public.mcp_retry_calendar_sync(p_task_id uuid DEFAULT NULL)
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
    LEFT JOIN LATERAL (SELECT job.status, job.updated_at FROM public.calendar_sync_jobs job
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
      AND ((p_task_id IS NOT NULL AND t.archived_at IS NULL AND t.completed_at IS NULL
        AND t.status NOT IN ('done', 'canceled') AND t.calendar_sync_enabled
        AND ((t.scheduled_start_at IS NOT NULL AND t.scheduled_end_at > t.scheduled_start_at) OR t.planned_for_date IS NOT NULL))
        OR (j.status = 'failed' AND (m.last_synced_at IS NULL OR j.updated_at > m.last_synced_at))
        OR (i.outcome = 'failed' AND (m.last_synced_at IS NULL OR i.updated_at > m.last_synced_at)))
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
CREATE FUNCTION private.enqueue_mcp_updated_task_calendar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF ((SELECT auth.jwt()) ->> 'client_id') IS NULL THEN RETURN NULL; END IF;
  IF NEW.owner_user_id IS DISTINCT FROM (SELECT auth.uid()) OR NOT private.has_active_mcp_permission('tasks.update') THEN
    RAISE EXCEPTION 'Calendar update permission required' USING ERRCODE = '42501';
  END IF;
  PERFORM private.mcp_enqueue_calendar_task(NEW.id, NOT NEW.calendar_sync_enabled OR NEW.scheduled_start_at IS NULL OR NEW.scheduled_end_at IS NULL OR NEW.archived_at IS NOT NULL OR NEW.completed_at IS NOT NULL OR NEW.status IN ('done', 'canceled'));
  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION private.enqueue_mcp_updated_task_calendar() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TRIGGER enqueue_mcp_updated_task_calendar AFTER UPDATE ON public.tasks FOR EACH ROW
WHEN (OLD.scheduled_start_at IS DISTINCT FROM NEW.scheduled_start_at OR OLD.scheduled_end_at IS DISTINCT FROM NEW.scheduled_end_at OR OLD.calendar_sync_enabled IS DISTINCT FROM NEW.calendar_sync_enabled OR OLD.calendar_reminder_minutes IS DISTINCT FROM NEW.calendar_reminder_minutes)
EXECUTE FUNCTION private.enqueue_mcp_updated_task_calendar();
