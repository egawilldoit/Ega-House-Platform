ALTER TABLE public.personal_expenses
  ADD COLUMN item_label text,
  ADD CONSTRAINT personal_expenses_item_label_check CHECK (item_label IS NULL OR (
    kind = 'expense' AND char_length(item_label) BETWEEN 1 AND 120
    AND item_label !~ '[[:cntrl:]]'
  ));
--> statement-breakpoint
GRANT UPDATE (item_label) ON public.personal_expenses TO authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.money_record_routine_movement(
  p_booking_date date,
  p_kind text,
  p_direction text,
  p_occurred_at timestamptz,
  p_amount_minor integer,
  p_category text,
  p_note text,
  p_merchant text,
  p_need_vs_want text,
  p_payment_method text,
  p_purpose text,
  p_counts_in_daily boolean,
  p_idempotency_key text,
  p_create_fingerprint text,
  p_item_label text
)
RETURNS public.personal_expenses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $routine_write$
DECLARE
  v_owner uuid := auth.uid();
  v_tracking public.money_periods;
  v_period public.money_periods;
  v_derived date;
  v_row public.personal_expenses;
  v_attempt integer;
BEGIN
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '42501';
  END IF;
  IF (SELECT auth.jwt()) ->> 'client_id' IS NOT NULL
     AND NOT public.mcp_finance_grant_allows('personal_ops.write') THEN
    RAISE EXCEPTION 'Finance write grant required' USING ERRCODE = '42501';
  END IF;
  IF p_booking_date IS NULL THEN
    RAISE EXCEPTION 'A booking date is required.' USING ERRCODE = '23514';
  END IF;
  IF p_kind IS NULL OR p_kind = 'opening' THEN
    RAISE EXCEPTION 'The routine write kind is invalid.' USING ERRCODE = '23514';
  END IF;
  IF NULLIF(btrim(COALESCE(p_idempotency_key, '')), '') IS NULL
     OR NULLIF(btrim(COALESCE(p_create_fingerprint, '')), '') IS NULL THEN
    RAISE EXCEPTION 'The routine write receipt is incomplete.' USING ERRCODE = '23514';
  END IF;

  -- Take the shared owner-scoped lock before resolving any row. The routine
  -- write, continuation and rollover adoption all enter through the same
  -- ascending order, so a concurrent rollover cannot invert the order and
  -- deadlock, and the lifecycle re-read below happens under that lock.
  PERFORM public.money_lock_owner_periods(v_owner);

  -- Lock the target period through the insert. A concurrent rollover cannot
  -- finalize the range between period resolution and the financial write.
  --
  -- A concurrent continuation can also supersede the exact row this statement
  -- was waiting on. PostgreSQL then re-checks the updated row against
  -- `lifecycle = 'tracking'`, finds no match, and returns no row: the committed
  -- successor is not in that statement's snapshot. Re-read in a fresh statement
  -- (a new READ COMMITTED snapshot) before concluding that no tracking period
  -- exists. This is the routine-write retry the continuation path needs so two
  -- first writes of a new month converge on the same successor.
  FOR v_attempt IN 1..3 LOOP
    SELECT * INTO v_tracking
    FROM public.money_periods
    WHERE owner_user_id = v_owner AND lifecycle = 'tracking'
    ORDER BY start_date DESC
    LIMIT 1
    FOR UPDATE;
    EXIT WHEN v_tracking.id IS NOT NULL;
  END LOOP;

  IF v_tracking.id IS NOT NULL THEN
    IF p_booking_date BETWEEN v_tracking.start_date AND v_tracking.end_date THEN
      v_period := v_tracking;
    ELSIF p_booking_date > v_tracking.end_date THEN
      -- The one controlled calendar continuation. It is nested in this
      -- transaction, so its supersession and successor roll back with a failed
      -- insert below.
      SELECT * INTO v_period
      FROM public.money_continue_period(p_booking_date);
    ELSE
      -- A non-finalized superseded period still owns routine entry for its own
      -- dates. `superseded` closes the forward window; it is not approval.
      SELECT * INTO v_period
      FROM public.money_periods
      WHERE owner_user_id = v_owner
        AND lifecycle = 'superseded'
        AND p_booking_date BETWEEN start_date AND end_date
      ORDER BY start_date DESC
      LIMIT 1
      FOR UPDATE;
      IF v_period.id IS NULL THEN
        RAISE EXCEPTION 'The date % is outside the writable period. Use the explicit historical correction path.', p_booking_date
          USING ERRCODE = '23514';
      END IF;
    END IF;
  ELSE
    SELECT * INTO v_period
    FROM public.money_periods
    WHERE owner_user_id = v_owner
      AND lifecycle = 'superseded'
      AND p_booking_date BETWEEN start_date AND end_date
    ORDER BY start_date DESC
    LIMIT 1
    FOR UPDATE;
    IF v_period.id IS NULL THEN
      -- With no tracking window, the latest ended period is the only source
      -- that may continue the calendar. Its own dates stay historical
      -- corrections; only later dates are continued. The continuation creates
      -- the successor atomically with this insert and leaves the source ended.
      SELECT * INTO v_period
      FROM public.money_periods
      WHERE owner_user_id = v_owner
      ORDER BY end_date DESC, start_date DESC
      LIMIT 1;
      IF v_period.id IS NOT NULL AND v_period.lifecycle = 'ended' THEN
        IF p_booking_date > v_period.end_date THEN
          SELECT * INTO v_period
          FROM public.money_continue_period(p_booking_date);
        ELSIF p_booking_date BETWEEN v_period.start_date AND v_period.end_date THEN
          RAISE EXCEPTION 'The date % belongs to the ended period %–%. Use the explicit historical correction path.',
            p_booking_date, v_period.start_date, v_period.end_date
            USING ERRCODE = '23514';
        ELSE
          RAISE EXCEPTION 'The date % is outside the writable period. Use the explicit historical correction path.', p_booking_date
            USING ERRCODE = '23514';
        END IF;
      ELSIF v_period.id IS NOT NULL THEN
        RAISE EXCEPTION 'There is no tracking period. Ended, superseded or rolled-over periods accept their own dates only through the explicit historical correction path.'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF v_period.id IS NOT NULL AND p_occurred_at IS NOT NULL THEN
    v_derived := (p_occurred_at AT TIME ZONE v_period.timezone)::date;
    IF v_derived IS DISTINCT FROM p_booking_date THEN
      RAISE EXCEPTION 'Booking date % does not match the supplied occurrence time in the Money period timezone (%).',
        p_booking_date, v_derived
        USING ERRCODE = '23514';
    END IF;
  END IF;

  INSERT INTO public.personal_expenses (
    owner_user_id, occurred_at, amount_minor, currency, category, item_label, note, merchant,
    need_vs_want, payment_method, purpose, counts_in_daily, idempotency_key,
    create_fingerprint, kind, direction, booking_date, period_id, created_at,
    updated_at
  ) VALUES (
    v_owner, p_occurred_at, p_amount_minor, 'MAD', p_category, p_item_label, p_note, p_merchant,
    p_need_vs_want, p_payment_method, p_purpose, COALESCE(p_counts_in_daily, false),
    p_idempotency_key, p_create_fingerprint, p_kind, p_direction, p_booking_date,
    v_period.id, statement_timestamp(), statement_timestamp()
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END
$routine_write$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.money_record_routine_movement(
  date, text, text, timestamptz, integer, text, text, text, text, text, text,
  boolean, text, text, text
) FROM PUBLIC, anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.money_record_routine_movement(
  date, text, text, timestamptz, integer, text, text, text, text, text, text,
  boolean, text, text, text
) TO authenticated;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.money_record_routine_movement(
  p_booking_date date,
  p_kind text,
  p_direction text,
  p_occurred_at timestamptz,
  p_amount_minor integer,
  p_category text,
  p_note text,
  p_merchant text,
  p_need_vs_want text,
  p_payment_method text,
  p_purpose text,
  p_counts_in_daily boolean,
  p_idempotency_key text,
  p_create_fingerprint text
)
RETURNS public.personal_expenses
LANGUAGE sql
SET search_path = ''
AS $routine_wrapper$
  SELECT public.money_record_routine_movement(
    p_booking_date, p_kind, p_direction, p_occurred_at, p_amount_minor,
    p_category, p_note, p_merchant, p_need_vs_want, p_payment_method, p_purpose,
    p_counts_in_daily, p_idempotency_key, p_create_fingerprint, NULL::text
  );
$routine_wrapper$;
