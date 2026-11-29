-- Queue scheduled MCP task creates in the same transaction as the task.
-- OAuth clients retain no access to Calendar integration settings.
CREATE FUNCTION private.enqueue_mcp_created_task_calendar()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  account_subject text;
  account_email text;
  destination_calendar text;
  destination_key text;
  event_id text;
BEGIN
  IF NEW.owner_user_id IS DISTINCT FROM (SELECT auth.uid())
    OR NOT private.has_active_mcp_permission('tasks.create')
    OR NEW.mcp_client_id IS DISTINCT FROM ((SELECT auth.jwt()) ->> 'client_id')
  THEN
    RAISE EXCEPTION 'MCP task Calendar identity mismatch' USING ERRCODE = '42501';
  END IF;

  SELECT nullif(btrim(settings.google_account_subject), ''),
         nullif(lower(btrim(settings.google_account_email)), ''),
         coalesce(nullif(btrim(settings.calendar_id), ''), 'primary')
  INTO account_subject, account_email, destination_calendar
  FROM public.calendar_integration_settings AS settings
  WHERE settings.owner_user_id = NEW.owner_user_id
    AND settings.provider = 'google'
    AND settings.connected_at IS NOT NULL
    AND settings.disconnected_at IS NULL
    AND settings.reconnect_required_at IS NULL
    AND coalesce(nullif(settings.access_token_encrypted, ''), nullif(settings.refresh_token_encrypted, '')) IS NOT NULL;

  IF coalesce(account_subject, account_email) IS NULL
    OR account_subject = 'unknown-account' OR account_email = 'unknown-account'
  THEN
    RETURN NULL;
  END IF;

  destination_key := coalesce(account_subject, account_email) || '|' || destination_calendar;
  -- Same stable ID as application/calendar-sync/rules.ts for generation one.
  event_id := 'ega' || left(encode(sha256(convert_to(
    'ega-house-calendar-event-v1|' || NEW.owner_user_id || '|' ||
    NEW.id || '|' || destination_key || '|1', 'UTF8'
  )), 'hex'), 48);

  PERFORM public.calendar_sync_enqueue_job(
    NEW.owner_user_id, NEW.id, event_id, 'upsert', destination_key,
    account_subject, account_email, destination_calendar, 1, false, now()
  );
  UPDATE public.tasks
  SET calendar_sync_status = 'pending', calendar_sync_failure_reason = NULL
  WHERE id = NEW.id AND owner_user_id = NEW.owner_user_id;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION private.enqueue_mcp_created_task_calendar() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TRIGGER enqueue_mcp_created_task_calendar
AFTER INSERT ON public.tasks
FOR EACH ROW
WHEN (
  NEW.mcp_operation_id IS NOT NULL AND NEW.mcp_client_id IS NOT NULL
  AND NEW.calendar_sync_enabled AND NEW.scheduled_start_at IS NOT NULL
  AND NEW.scheduled_end_at > NEW.scheduled_start_at AND NEW.archived_at IS NULL
)
EXECUTE FUNCTION private.enqueue_mcp_created_task_calendar();
