-- A batch owns its receipt in the same transaction as every ledger change.
CREATE FUNCTION public.money_record_expense_batch(
  p_operation_id uuid,
  p_args_hash text,
  p_booking_date date,
  p_purchases jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $batch$
DECLARE
  v_claim record;
  v_purchase jsonb;
  v_occurred_at timestamptz;
  v_utc_date date;
  v_booking_date date;
  v_row public.personal_expenses;
  v_period public.money_periods;
  v_receipts jsonb := '[]'::jsonb;
  v_cash jsonb;
  v_result jsonb;
  v_tool constant text := 'ega_money_create_expenses';
BEGIN
  IF NOT public.mcp_finance_grant_allows('personal_ops.write') THEN
    RAISE EXCEPTION 'Money write grant required' USING ERRCODE = '42501';
  END IF;
  IF p_booking_date IS NULL OR jsonb_typeof(p_purchases) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid expense batch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_purchases) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'A batch requires 1 to 20 purchases' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO STRICT v_claim
    FROM public.mcp_claim_mutation_receipt(v_tool, p_operation_id, p_args_hash);
  IF v_claim.claim_outcome = 'REPLAY' THEN
    RETURN v_claim.existing_result || jsonb_build_object('replayed', true);
  END IF;
  IF v_claim.claim_outcome <> 'CLAIM_GRANTED' THEN
    RETURN jsonb_build_object('ok', false, 'operationId', p_operation_id,
      'error', jsonb_build_object('code', v_claim.claim_outcome,
        'message', 'The operation is already executing or its arguments differ.'));
  END IF;

  -- Prefer the tracking period when its calendar contains the occurrence.
  -- Keep period selection and ledger writes under the same owner lock.
  PERFORM public.money_lock_owner_periods(auth.uid());
  v_occurred_at := (p_purchases->0->>'occurredAt')::timestamptz;
  v_utc_date := (v_occurred_at AT TIME ZONE 'UTC')::date;
  SELECT (v_occurred_at AT TIME ZONE timezone)::date INTO v_booking_date
    FROM public.money_periods
    WHERE owner_user_id = auth.uid() AND lifecycle IN ('tracking', 'superseded')
      AND start_date <= v_utc_date + 1 AND end_date >= v_utc_date - 1
      AND (v_occurred_at AT TIME ZONE timezone)::date BETWEEN start_date AND end_date
    ORDER BY (lifecycle = 'tracking') DESC, start_date DESC LIMIT 1;

  IF NOT FOUND THEN
    SELECT (v_occurred_at AT TIME ZONE timezone)::date INTO v_booking_date
      FROM public.money_periods
      WHERE owner_user_id = auth.uid()
      ORDER BY (lifecycle = 'tracking') DESC, end_date DESC, start_date DESC LIMIT 1;
    IF NOT FOUND THEN
      v_booking_date := p_booking_date;
    END IF;
  END IF;

  FOR v_purchase IN SELECT value FROM jsonb_array_elements(p_purchases) LOOP
    SELECT * INTO STRICT v_row FROM public.money_record_routine_movement(
      v_booking_date, 'expense', 'out', (v_purchase->>'occurredAt')::timestamptz,
      (v_purchase->>'amountMinor')::integer, v_purchase->>'category',
      v_purchase->>'note', v_purchase->>'merchant', v_purchase->>'needVsWant',
      v_purchase->>'paymentMethod', NULL, (v_purchase->>'countsInDaily')::boolean, v_purchase->>'idempotencyKey',
      v_purchase->>'createFingerprint', v_purchase->>'itemLabel'
    );
    v_receipts := v_receipts || jsonb_build_array(jsonb_build_object(
      'id', v_row.id, 'version', v_row.version, 'bookingDate', v_row.booking_date,
      'amountMinor', v_row.amount_minor, 'category', v_row.category,
      'itemLabel', v_row.item_label, 'idempotencyKey', v_row.idempotency_key));
  END LOOP;

  IF public.mcp_finance_grant_allows('personal_ops.read') THEN
    SELECT * INTO v_period FROM public.money_periods
      WHERE owner_user_id = auth.uid() AND lifecycle = 'tracking'
      ORDER BY start_date DESC LIMIT 1;
    IF FOUND THEN
      v_cash := public.money_reserve_inputs(v_period.id, least(v_period.end_date,
        greatest(v_period.start_date, (statement_timestamp() AT TIME ZONE v_period.timezone)::date)));
    END IF;
  END IF;
  v_result := jsonb_build_object('ok', true, 'operationId', p_operation_id,
    'expenses', v_receipts, 'replayed', false, 'currency', 'MAD',
    'currentTotalMinor', v_cash->'recordedCashMinor');
  PERFORM public.mcp_store_mutation_result(v_tool, p_operation_id, v_claim.claim_token, v_result);
  RETURN v_result;
END
$batch$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.money_record_expense_batch(uuid, text, date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.money_record_expense_batch(uuid, text, date, jsonb) TO authenticated;
--> statement-breakpoint
CREATE FUNCTION public.money_mcp_operation_status(p_operation_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $status$
DECLARE
  v_client text := (SELECT auth.jwt()) ->> 'client_id';
  v_operations jsonb;
BEGIN
  IF auth.uid() IS NULL OR NULLIF(v_client, '') IS NULL
     OR NOT public.mcp_finance_grant_allows('personal_ops.read') THEN
    RAISE EXCEPTION 'Money read grant required' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'tool', tool_name,
    'status', CASE
      WHEN status = 'SUCCEEDED' THEN 'saved'
      WHEN status = 'FAILED_FINAL' THEN 'rejected'
      WHEN status IN ('CLAIMED', 'EXECUTING') AND lease_expires_at > now() THEN 'in_progress'
      ELSE 'unknown'
    END,
    'result', CASE WHEN status = 'SUCCEEDED' THEN result_payload ELSE NULL END
  ) ORDER BY tool_name), '[]'::jsonb)
  INTO v_operations FROM public.mcp_mutation_receipts
  WHERE owner_user_id = auth.uid() AND oauth_client_id = v_client
    AND operation_id = p_operation_id AND tool_name LIKE 'ega\_money\_%';
  RETURN v_operations;
END
$status$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.money_mcp_operation_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.money_mcp_operation_status(uuid) TO authenticated;
