ALTER TABLE public.money_obligations
  ALTER COLUMN due_date DROP NOT NULL,
  ADD CONSTRAINT money_obligations_undated_one_off_check CHECK (due_date IS NOT NULL OR template_id IS NULL);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.money_outstanding_commitments_minor(
  p_period_id uuid,
  p_cutoff date,
  p_include_cutoff boolean
) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $commitments$
DECLARE
  v_period public.money_periods;
  v_total integer;
BEGIN
  SELECT * INTO v_period FROM public.money_periods
    WHERE id = p_period_id AND owner_user_id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Money period is unavailable' USING ERRCODE = '42501';
  END IF;
  IF p_cutoff IS NULL
     OR p_cutoff < v_period.start_date
     OR p_cutoff > v_period.end_date THEN
    RAISE EXCEPTION 'Money commitment cutoff is outside its period'
      USING ERRCODE = '22007';
  END IF;

  SELECT COALESCE(sum(o.amount_minor) FILTER (WHERE h.state = 'pending'), 0)::integer
    INTO v_total
    FROM public.money_obligations o
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN jsonb_array_length(o.state_history) > 0 THEN
          COALESCE((
            SELECT e->>'state'
            FROM jsonb_array_elements(o.state_history) e
            WHERE CASE WHEN p_include_cutoff
              THEN (e->>'effectiveDate')::date <= p_cutoff
              ELSE (e->>'effectiveDate')::date < p_cutoff END
            ORDER BY (e->>'effectiveDate')::date DESC,
              (e->>'version')::integer DESC
            LIMIT 1
          ), 'pending')
        WHEN (o.created_at AT TIME ZONE v_period.timezone)::date > p_cutoff THEN NULL
        WHEN NOT p_include_cutoff
          AND (o.created_at AT TIME ZONE v_period.timezone)::date = p_cutoff
          AND NOT (p_cutoff = v_period.start_date AND o.state = 'pending') THEN NULL
        WHEN p_include_cutoff
          AND (o.state = 'pending' OR o.state_effective_date <= p_cutoff)
          THEN o.state
        WHEN NOT p_include_cutoff
          AND (o.state = 'pending' OR o.state_effective_date < p_cutoff)
          THEN o.state
        ELSE 'pending'
      END AS state
    ) h
    WHERE o.owner_user_id = auth.uid()
      AND COALESCE(o.due_date, o.period_start) BETWEEN v_period.start_date AND v_period.end_date;

  RETURN COALESCE(v_total, 0);
END
$commitments$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.money_calculate_day_start_baseline(
  p_period_id uuid, p_date date, p_rebase boolean
) RETURNS public.money_day_start_baselines
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $baseline$
DECLARE
  v_period public.money_periods;
  v_policy public.money_policy_versions;
  v_row public.money_day_start_baselines;
  v_version integer;
  v_opening integer;
  v_cash integer;
  v_commitments integer;
  v_savings integer;
  v_emergency integer;
  v_savings_target integer;
  v_emergency_target integer;
  v_ledger jsonb;
  v_funding jsonb;
  v_unknown boolean := false;
  v_unknown_opening boolean := false;
  v_unknown_obligations boolean := false;
BEGIN
  SELECT * INTO v_period FROM public.money_periods
    WHERE id = p_period_id AND owner_user_id = auth.uid()
      AND start_date <= p_date AND end_date >= p_date FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Money period or date is unavailable'; END IF;
  SELECT * INTO v_row FROM public.money_day_start_baselines
    WHERE owner_user_id = auth.uid() AND period_id = p_period_id AND date = p_date
    ORDER BY version DESC LIMIT 1;
  IF FOUND AND NOT p_rebase THEN RETURN v_row; END IF;
  -- Initial setup must be explicitly completed by the owner. Until then the
  -- obligation set is unknown, even when it currently contains no rows.
  IF NOT v_period.day_start_setup_completed THEN
    SELECT COALESCE(max(version), 0) + 1 INTO v_version
      FROM public.money_day_start_baselines
      WHERE owner_user_id = auth.uid() AND period_id = p_period_id AND date = p_date;
    INSERT INTO public.money_day_start_baselines
      (owner_user_id, period_id, date, version, policy_version_id, algorithm_version,
       availability, unavailable_reason, inputs)
    VALUES (auth.uid(), p_period_id, p_date, v_version, NULL,
      'safe-flexible-start-of-day-v1', 'unavailable', 'initial_setup_incomplete',
      jsonb_build_object('setupComplete', false));
    RETURN (SELECT b FROM public.money_day_start_baselines b WHERE b.owner_user_id = auth.uid()
      AND b.period_id = p_period_id AND b.date = p_date AND b.version = v_version);
  END IF;
  -- Serialize the version allocation for this period/date via the period lock.
  SELECT * INTO v_policy FROM public.money_policy_versions
    WHERE owner_user_id = auth.uid()
      AND period_id = p_period_id AND effective_date <= p_date
    ORDER BY effective_date DESC, version DESC LIMIT 1;
  SELECT COALESCE(max(version), 0) + 1 INTO v_version
    FROM public.money_day_start_baselines
    WHERE owner_user_id = auth.uid() AND period_id = p_period_id AND date = p_date;
  v_savings_target := CASE WHEN v_policy.policy #> '{settings}' ? 'savingsTargetMinor'
    THEN (v_policy.policy #>> '{settings,savingsTargetMinor}')::integer END;
  v_emergency_target := CASE WHEN v_policy.policy #> '{settings}' ? 'emergencyTargetMinor'
    THEN (v_policy.policy #>> '{settings,emergencyTargetMinor}')::integer END;
  SELECT amount_minor INTO v_opening FROM public.personal_expenses
   WHERE owner_user_id = auth.uid()
     AND period_id = p_period_id AND id = v_period.opening_movement_id
     AND kind = 'opening' AND deleted_at IS NULL;
  IF v_opening IS NULL THEN v_unknown_opening := true; END IF;

  -- Canonical owner + booking-date window, never a `period_id` filter.
  v_ledger := public.money_ledger_direction_totals(
    v_period.start_date, p_date - 1
  );
  v_cash := COALESCE(v_opening, 0)
    + (v_ledger->>'inflowsMinor')::integer
    - (v_ledger->>'outflowsMinor')::integer;
  v_funding := public.money_reserve_funding_totals(
    v_period.start_date, p_date - 1
  );
  v_savings := (v_funding->>'fundedSavingsMinor')::integer;
  v_emergency := (v_funding->>'emergencyUsedMinor')::integer;

  v_commitments := public.money_outstanding_commitments_minor(
    p_period_id, p_date, false
  );

  -- Current state alone cannot reconstruct prior days. Require history for any
  -- obligation whose state has changed; events effective on p_date are excluded.
  SELECT COALESCE(bool_or(state_history = '[]'::jsonb AND state_effective_date < p_date AND state <> 'pending'), false)
    INTO v_unknown_obligations FROM public.money_obligations
   WHERE owner_user_id = auth.uid()
     AND COALESCE(due_date, period_start) BETWEEN v_period.start_date AND v_period.end_date
     -- An occurrence first recorded on or after this exclusive cutoff is
     -- excluded by money_outstanding_commitments_minor and needs no history.
     AND (created_at AT TIME ZONE v_period.timezone)::date < p_date
     AND NOT (state = 'paid' AND COALESCE(payment_evidence->>'kind', '') = 'reconciled_historical_import');
  v_unknown := v_unknown_opening OR v_unknown_obligations;
  IF v_savings_target IS NULL OR v_emergency_target IS NULL OR v_unknown THEN
    INSERT INTO public.money_day_start_baselines
      (owner_user_id, period_id, date, version, policy_version_id, algorithm_version,
       availability, unavailable_reason, inputs)
    VALUES (auth.uid(), p_period_id, p_date, v_version, v_policy.id,
      COALESCE(v_policy.policy->>'algorithmVersion', 'safe-flexible-start-of-day-v1'),
      'unavailable', CASE
        WHEN v_unknown_obligations THEN 'obligation_history_incomplete'
        WHEN v_unknown_opening THEN 'opening_balance_unknown'
        ELSE 'effective_policy_incomplete'
      END,
      jsonb_build_object('policyEffectiveDate', v_policy.effective_date, 'lifecycleCutoff', p_date));
  ELSE
    INSERT INTO public.money_day_start_baselines
      (owner_user_id, period_id, date, version, policy_version_id, algorithm_version,
       availability, cash_minor, commitments_minor, savings_target_minor, savings_funded_minor,
       emergency_target_minor, emergency_used_minor, inputs)
    VALUES (auth.uid(), p_period_id, p_date, v_version, v_policy.id,
      COALESCE(v_policy.policy->>'algorithmVersion', 'safe-flexible-start-of-day-v1'), 'available',
      v_cash, v_commitments, v_savings_target, v_savings, v_emergency_target, v_emergency,
      jsonb_build_object('policyEffectiveDate', v_policy.effective_date, 'lifecycleCutoff', p_date,
        'openingAmountMinor', v_opening));
  END IF;
  SELECT * INTO v_row FROM public.money_day_start_baselines
   WHERE owner_user_id = auth.uid() AND period_id = p_period_id AND date = p_date AND version = v_version;
  RETURN v_row;
END
$baseline$;
