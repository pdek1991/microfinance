-- ============================================================================
-- 003_functions.sql
-- Atomic PostgreSQL Financial & Schedule RPC Functions
-- ============================================================================

-- Helper: current IST business date
CREATE OR REPLACE FUNCTION public.ist_today()
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
$$;

-- Helper: get current authenticated user's role safely
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = true;
$$;

-- Helper: check if current user is ADMIN
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'ADMIN' AND is_active = true
  );
$$;

-- Helper: check if current user is ADMIN or STAFF
CREATE OR REPLACE FUNCTION public.is_staff_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('ADMIN', 'STAFF') AND is_active = true
  );
$$;

-- 1. Recalculate loan and schedule derived balances strictly from committed transactions & approved adjustments
CREATE OR REPLACE FUNCTION public.recalculate_loan_balances(p_loan_id UUID)
RETURNS TABLE (
  total_contractual_repayment NUMERIC,
  total_actual_received NUMERIC,
  total_approved_adjustments NUMERIC,
  remaining_contractual_repayment NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loan public.loans%ROWTYPE;
  v_total_received NUMERIC(14,2);
  v_total_credits NUMERIC(14,2);
  v_total_debits NUMERIC(14,2);
  v_net_adjustments NUMERIC(14,2);
  v_remaining NUMERIC(14,2);
  v_sched RECORD;
  v_day_paid NUMERIC(14,2);
  v_cum_paid NUMERIC(14,2) := 0;
  v_new_status TEXT;
BEGIN
  SELECT * INTO v_loan FROM public.loans WHERE id = p_loan_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOAN_NOT_FOUND: Loan % does not exist', p_loan_id;
  END IF;

  SELECT COALESCE(SUM(pt.amount), 0)
  INTO v_total_received
  FROM public.payment_transactions pt
  WHERE pt.loan_id = p_loan_id
    AND pt.status = 'COMMITTED';

  SELECT
    COALESCE(SUM(CASE WHEN adjustment_type IN ('SETTLEMENT_DISCOUNT', 'PRECLOSURE_WAIVER', 'CORRECTION_CREDIT') THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN adjustment_type = 'CORRECTION_DEBIT' THEN amount ELSE 0 END), 0)
  INTO v_total_credits, v_total_debits
  FROM public.financial_adjustments
  WHERE loan_id = p_loan_id
    AND status = 'APPROVED';

  v_net_adjustments := GREATEST(0, v_total_credits - v_total_debits);
  v_remaining := GREATEST(0, v_loan.total_contractual_repayment - v_total_received - v_net_adjustments);

  UPDATE public.loans
  SET
    total_actual_received = v_total_received,
    total_approved_adjustments = v_net_adjustments,
    remaining_contractual_repayment = v_remaining,
    updated_at = NOW()
  WHERE id = p_loan_id;

  -- Update each schedule row's actual_received_amount, status, and running balance
  FOR v_sched IN
    SELECT * FROM public.collection_schedules
    WHERE loan_id = p_loan_id
    ORDER BY day_number ASC
  LOOP
    SELECT COALESCE(SUM(pt.amount), 0)
    INTO v_day_paid
    FROM public.payment_transactions pt
    WHERE pt.loan_id = p_loan_id
      AND pt.status = 'COMMITTED'
      AND (pt.schedule_id = v_sched.id OR (pt.schedule_id IS NULL AND pt.payment_date = v_sched.scheduled_date));

    v_cum_paid := v_cum_paid + v_day_paid;

    IF v_sched.status = 'CANCELLED' THEN
      v_new_status := 'CANCELLED';
    ELSIF v_day_paid >= v_sched.expected_amount AND v_sched.expected_amount > 0 THEN
      v_new_status := 'PAID';
    ELSIF v_day_paid > 0 AND v_day_paid < v_sched.expected_amount THEN
      v_new_status := 'PARTIALLY_PAID';
    ELSIF v_sched.status = 'MISSED' THEN
      v_new_status := 'MISSED';
    ELSE
      -- Check if there was a reversed txn and zero committed txn
      IF EXISTS (
        SELECT 1 FROM public.payment_transactions pt2
        WHERE pt2.loan_id = p_loan_id
          AND pt2.status = 'REVERSED'
          AND (pt2.schedule_id = v_sched.id OR (pt2.schedule_id IS NULL AND pt2.payment_date = v_sched.scheduled_date))
      ) THEN
        v_new_status := 'REVERSED';
      ELSE
        v_new_status := 'PENDING';
      END IF;
    END IF;

    UPDATE public.collection_schedules
    SET
      actual_received_amount = v_day_paid,
      running_contractual_balance = GREATEST(0, v_loan.total_contractual_repayment - v_cum_paid - v_net_adjustments),
      status = v_new_status,
      updated_at = NOW()
    WHERE id = v_sched.id;
  END LOOP;

  RETURN QUERY SELECT
    v_loan.total_contractual_repayment,
    v_total_received,
    v_net_adjustments,
    v_remaining;
END;
$$;

-- 2. Idempotent daily schedule generator
CREATE OR REPLACE FUNCTION public.generate_daily_schedules(
  p_loan_id UUID DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loan RECORD;
  v_day INTEGER;
  v_date DATE;
  v_inserted INTEGER := 0;
  v_rows INTEGER;
BEGIN
  FOR v_loan IN
    SELECT * FROM public.loans
    WHERE status = 'ACTIVE'
      AND (p_loan_id IS NULL OR id = p_loan_id)
  LOOP
    FOR v_day IN 1..v_loan.duration_days LOOP
      v_date := v_loan.start_date + (v_day - 1);
      INSERT INTO public.collection_schedules (
        loan_id, customer_id, day_number, scheduled_date,
        expected_amount, actual_received_amount, running_contractual_balance,
        status, created_by, updated_by
      )
      VALUES (
        v_loan.id, v_loan.customer_id, v_day, v_date,
        v_loan.daily_installment, 0, v_loan.total_contractual_repayment,
        'PENDING', p_actor_id, p_actor_id
      )
      ON CONFLICT (loan_id, day_number) DO NOTHING;

      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_inserted := v_inserted + v_rows;
    END LOOP;
    PERFORM public.recalculate_loan_balances(v_loan.id);
  END LOOP;

  RETURN v_inserted;
END;
$$;

-- 3. Atomic loan creation enforcing one-active-loan rule + snapshot + schedule generation
CREATE OR REPLACE FUNCTION public.create_loan_with_schedule(
  p_customer_id UUID,
  p_plan_id UUID,
  p_start_date DATE,
  p_notes TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS public.loans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer public.customers%ROWTYPE;
  v_plan public.loan_plans%ROWTYPE;
  v_active_loan public.loans%ROWTYPE;
  v_total NUMERIC(14,2);
  v_loan public.loans%ROWTYPE;
BEGIN
  SELECT * INTO v_customer FROM public.customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_NOT_FOUND: Customer does not exist';
  END IF;
  IF v_customer.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'CUSTOMER_ARCHIVED: Cannot create loan for archived customer';
  END IF;

  SELECT * INTO v_active_loan
  FROM public.loans
  WHERE customer_id = p_customer_id AND status = 'ACTIVE'
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'ACTIVE_LOAN_EXISTS: Customer already has active loan % with remaining repayment %',
      v_active_loan.loan_code, v_active_loan.remaining_contractual_repayment;
  END IF;

  SELECT * INTO v_plan FROM public.loan_plans WHERE id = p_plan_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAN_NOT_FOUND: Loan plan does not exist';
  END IF;
  IF NOT v_plan.is_active THEN
    RAISE EXCEPTION 'PLAN_INACTIVE: Loan plan is disabled for new loans';
  END IF;

  v_total := v_plan.daily_installment * v_plan.duration_days;

  INSERT INTO public.loans (
    customer_id, plan_id, plan_name_snapshot,
    principal_amount, daily_installment, duration_days,
    total_contractual_repayment, total_actual_received,
    total_approved_adjustments, remaining_contractual_repayment,
    start_date, expected_end_date, status, notes,
    created_by, updated_by
  )
  VALUES (
    p_customer_id, p_plan_id, v_plan.name,
    v_plan.principal_amount, v_plan.daily_installment, v_plan.duration_days,
    v_total, 0, 0, v_total,
    p_start_date, p_start_date + (v_plan.duration_days - 1), 'ACTIVE', p_notes,
    p_actor_id, p_actor_id
  )
  RETURNING * INTO v_loan;

  PERFORM public.generate_daily_schedules(v_loan.id, p_actor_id);

  INSERT INTO public.audit_logs (
    entity_type, entity_id, action, new_value, reason,
    customer_id, loan_id, actor_profile_id
  )
  VALUES (
    'LOAN', v_loan.id, 'LOAN_CREATED',
    to_jsonb(v_loan),
    COALESCE(p_notes, 'New loan originated'),
    p_customer_id, v_loan.id, p_actor_id
  );

  RETURN v_loan;
END;
$$;

-- 4. Atomic payment posting with idempotency, duplicate protection, and balance recalculation
CREATE OR REPLACE FUNCTION public.post_payment_transaction(
  p_loan_id UUID,
  p_payment_date DATE,
  p_amount NUMERIC(14,2),
  p_payment_mode TEXT DEFAULT 'CASH',
  p_payment_channel TEXT DEFAULT 'WEB',
  p_idempotency_key TEXT DEFAULT NULL,
  p_is_additional_payment BOOLEAN DEFAULT false,
  p_additional_reason TEXT DEFAULT NULL,
  p_external_reference TEXT DEFAULT NULL,
  p_telegram_group_id BIGINT DEFAULT NULL,
  p_telegram_user_id BIGINT DEFAULT NULL,
  p_telegram_message_id BIGINT DEFAULT NULL,
  p_telegram_update_id BIGINT DEFAULT NULL,
  p_batch_id UUID DEFAULT NULL,
  p_entered_by UUID DEFAULT NULL,
  p_approved_by UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS public.payment_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loan public.loans%ROWTYPE;
  v_existing_idem public.payment_transactions%ROWTYPE;
  v_existing_same_day_count INTEGER;
  v_schedule public.collection_schedules%ROWTYPE;
  v_txn public.payment_transactions%ROWTYPE;
  v_idem_key TEXT;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Payment amount must be greater than zero';
  END IF;

  v_idem_key := COALESCE(NULLIF(TRIM(p_idempotency_key), ''), gen_random_uuid()::TEXT);

  -- Idempotency check
  SELECT * INTO v_existing_idem
  FROM public.payment_transactions
  WHERE idempotency_key = v_idem_key;

  IF FOUND THEN
    RETURN v_existing_idem;
  END IF;

  -- Lock loan row
  SELECT * INTO v_loan FROM public.loans WHERE id = p_loan_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOAN_NOT_FOUND: Loan % not found', p_loan_id;
  END IF;

  IF v_loan.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'LOAN_ALREADY_CLOSED: Loan % is % and cannot accept payments',
      v_loan.loan_code, v_loan.status;
  END IF;

  IF p_payment_date < v_loan.start_date THEN
    RAISE EXCEPTION 'PAYMENT_DATE_OUT_OF_RANGE: Payment date % is before loan start date %',
      p_payment_date, v_loan.start_date;
  END IF;

  -- Same-day duplicate check
  SELECT COUNT(*)
  INTO v_existing_same_day_count
  FROM public.payment_transactions
  WHERE loan_id = p_loan_id
    AND payment_date = p_payment_date
    AND status = 'COMMITTED';

  IF v_existing_same_day_count > 0 THEN
    IF NOT p_is_additional_payment THEN
      RAISE EXCEPTION 'DUPLICATE_PAYMENT: Payment already exists for loan % on %',
        v_loan.loan_code, p_payment_date;
    END IF;
    IF p_approved_by IS NULL OR NULLIF(TRIM(p_additional_reason), '') IS NULL THEN
      RAISE EXCEPTION 'ADDITIONAL_APPROVAL_REQUIRED: Authorized approval and reason are required for additional same-day payment';
    END IF;
  END IF;

  -- Resolve matching schedule row if exists
  SELECT * INTO v_schedule
  FROM public.collection_schedules
  WHERE loan_id = p_loan_id AND scheduled_date = p_payment_date
  LIMIT 1;

  INSERT INTO public.payment_transactions (
    customer_id, loan_id, schedule_id, payment_date, amount,
    payment_mode, payment_channel, is_additional_payment, additional_payment_reason,
    external_reference, telegram_group_id, telegram_user_id, telegram_message_id,
    telegram_update_id, batch_id, idempotency_key, status,
    entered_by, approved_by, notes
  )
  VALUES (
    v_loan.customer_id, p_loan_id, v_schedule.id, p_payment_date, p_amount,
    p_payment_mode, p_payment_channel, p_is_additional_payment, p_additional_reason,
    p_external_reference, p_telegram_group_id, p_telegram_user_id, p_telegram_message_id,
    p_telegram_update_id, p_batch_id, v_idem_key, 'COMMITTED',
    p_entered_by, p_approved_by, p_notes
  )
  RETURNING * INTO v_txn;

  PERFORM public.recalculate_loan_balances(p_loan_id);

  INSERT INTO public.audit_logs (
    entity_type, entity_id, action, new_value, reason,
    customer_id, loan_id, actor_profile_id
  )
  VALUES (
    'PAYMENT_TRANSACTION', v_txn.id, 'PAYMENT_POSTED',
    to_jsonb(v_txn),
    COALESCE(p_additional_reason, p_notes, 'Payment committed'),
    v_loan.customer_id, p_loan_id, COALESCE(p_entered_by, p_approved_by)
  );

  RETURN v_txn;
END;
$$;

-- 5. Atomic payment reversal (immutable original row preserved)
CREATE OR REPLACE FUNCTION public.reverse_payment_transaction(
  p_transaction_id UUID,
  p_reason TEXT,
  p_actor_id UUID
)
RETURNS public.payment_reversals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_txn public.payment_transactions%ROWTYPE;
  v_reversal public.payment_reversals%ROWTYPE;
BEGIN
  IF NULLIF(TRIM(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Reversal reason is mandatory';
  END IF;

  SELECT * INTO v_txn FROM public.payment_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TRANSACTION_NOT_FOUND: Payment transaction not found';
  END IF;

  IF v_txn.status = 'REVERSED' THEN
    RAISE EXCEPTION 'ALREADY_REVERSED: Transaction % is already reversed', v_txn.txn_code;
  END IF;

  INSERT INTO public.payment_reversals (
    original_transaction_id, loan_id, customer_id, reversed_amount,
    reason, reversed_by, approved_by
  )
  VALUES (
    v_txn.id, v_txn.loan_id, v_txn.customer_id, v_txn.amount,
    p_reason, p_actor_id, p_actor_id
  )
  RETURNING * INTO v_reversal;

  UPDATE public.payment_transactions
  SET status = 'REVERSED'
  WHERE id = v_txn.id;

  PERFORM public.recalculate_loan_balances(v_txn.loan_id);

  INSERT INTO public.audit_logs (
    entity_type, entity_id, action, original_value, new_value, reason,
    customer_id, loan_id, actor_profile_id
  )
  VALUES (
    'PAYMENT_REVERSAL', v_reversal.id, 'PAYMENT_REVERSED',
    to_jsonb(v_txn), to_jsonb(v_reversal), p_reason,
    v_txn.customer_id, v_txn.loan_id, p_actor_id
  );

  RETURN v_reversal;
END;
$$;

-- 6. Atomic loan closure / preclosure
CREATE OR REPLACE FUNCTION public.close_or_preclose_loan(
  p_loan_id UUID,
  p_closure_type TEXT,
  p_closure_date DATE,
  p_settlement_amount NUMERIC(14,2),
  p_adjustment_amount NUMERIC(14,2) DEFAULT 0,
  p_adjustment_reason TEXT DEFAULT NULL,
  p_payment_mode TEXT DEFAULT 'CASH',
  p_payment_reference TEXT DEFAULT NULL,
  p_remarks TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS public.loan_closures
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loan public.loans%ROWTYPE;
  v_actor public.profiles%ROWTYPE;
  v_outstanding NUMERIC(14,2);
  v_settlement_txn public.payment_transactions%ROWTYPE;
  v_closure public.loan_closures%ROWTYPE;
  v_target_loan_status TEXT;
BEGIN
  IF p_closure_type NOT IN ('FULL_COMPLETION', 'PRECLOSURE', 'CANCELLED') THEN
    RAISE EXCEPTION 'INVALID_CLOSURE_TYPE: Invalid closure type %', p_closure_type;
  END IF;

  SELECT * INTO v_actor FROM public.profiles WHERE id = p_actor_id;
  IF NOT FOUND OR v_actor.role <> 'ADMIN' OR NOT v_actor.is_active THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only active ADMIN can close or preclose a loan';
  END IF;

  SELECT * INTO v_loan FROM public.loans WHERE id = p_loan_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOAN_NOT_FOUND: Loan not found';
  END IF;
  IF v_loan.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'LOAN_ALREADY_CLOSED: Loan % is already %', v_loan.loan_code, v_loan.status;
  END IF;

  PERFORM public.recalculate_loan_balances(p_loan_id);
  SELECT * INTO v_loan FROM public.loans WHERE id = p_loan_id;
  v_outstanding := v_loan.remaining_contractual_repayment;

  IF p_settlement_amount < 0 OR p_adjustment_amount < 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Settlement and adjustment cannot be negative';
  END IF;

  IF p_closure_type <> 'CANCELLED' THEN
    IF (p_settlement_amount + p_adjustment_amount) <> v_outstanding THEN
      RAISE EXCEPTION 'BALANCE_MISMATCH: Settlement (%) + Adjustment (%) must equal exact outstanding (%)',
        p_settlement_amount, p_adjustment_amount, v_outstanding;
    END IF;
  END IF;

  IF p_adjustment_amount > 0 THEN
    IF NULLIF(TRIM(p_adjustment_reason), '') IS NULL THEN
      RAISE EXCEPTION 'ADJUSTMENT_REASON_REQUIRED: Reason is mandatory when applying a settlement discount or waiver';
    END IF;

    INSERT INTO public.financial_adjustments (
      loan_id, customer_id, adjustment_type, amount, reason,
      status, requested_by, approved_by, approved_at
    )
    VALUES (
      p_loan_id, v_loan.customer_id,
      CASE WHEN p_closure_type = 'PRECLOSURE' THEN 'PRECLOSURE_WAIVER' ELSE 'SETTLEMENT_DISCOUNT' END,
      p_adjustment_amount, p_adjustment_reason,
      'APPROVED', p_actor_id, p_actor_id, NOW()
    );
  END IF;

  IF p_settlement_amount > 0 THEN
    v_settlement_txn := public.post_payment_transaction(
      p_loan_id := p_loan_id,
      p_payment_date := p_closure_date,
      p_amount := p_settlement_amount,
      p_payment_mode := COALESCE(p_payment_mode, 'CASH'),
      p_payment_channel := 'CLOSURE',
      p_idempotency_key := COALESCE(p_idempotency_key, 'CLOSURE-' || p_loan_id::TEXT),
      p_is_additional_payment := true,
      p_additional_reason := COALESCE(p_remarks, 'Loan closure settlement'),
      p_external_reference := p_payment_reference,
      p_entered_by := p_actor_id,
      p_approved_by := p_actor_id,
      p_notes := p_remarks
    );
  END IF;

  v_target_loan_status := CASE
    WHEN p_closure_type = 'FULL_COMPLETION' THEN 'COMPLETED'
    WHEN p_closure_type = 'PRECLOSURE' THEN 'PRECLOSED'
    ELSE 'CANCELLED'
  END;

  -- Cancel future pending schedules without deleting historical rows
  UPDATE public.collection_schedules
  SET status = 'CANCELLED', updated_by = p_actor_id, updated_at = NOW()
  WHERE loan_id = p_loan_id
    AND scheduled_date > p_closure_date
    AND status = 'PENDING';

  UPDATE public.loans
  SET
    status = v_target_loan_status,
    closed_date = p_closure_date,
    updated_by = p_actor_id,
    updated_at = NOW()
  WHERE id = p_loan_id;

  PERFORM public.recalculate_loan_balances(p_loan_id);

  INSERT INTO public.loan_closures (
    loan_id, customer_id, closure_type, closure_date,
    total_contractual_repayment, total_received_before_closure,
    outstanding_before_closure, settlement_amount_received,
    adjustment_amount, settlement_transaction_id,
    payment_mode, payment_reference, remarks, closed_by, approved_by
  )
  VALUES (
    p_loan_id, v_loan.customer_id, p_closure_type, p_closure_date,
    v_loan.total_contractual_repayment, v_loan.total_actual_received,
    v_outstanding, p_settlement_amount,
    p_adjustment_amount, v_settlement_txn.id,
    p_payment_mode, p_payment_reference, p_remarks, p_actor_id, p_actor_id
  )
  RETURNING * INTO v_closure;

  INSERT INTO public.audit_logs (
    entity_type, entity_id, action, new_value, reason,
    customer_id, loan_id, actor_profile_id
  )
  VALUES (
    'LOAN_CLOSURE', v_closure.id, 'LOAN_' || v_target_loan_status,
    to_jsonb(v_closure), COALESCE(p_remarks, p_adjustment_reason, 'Loan closed'),
    v_loan.customer_id, p_loan_id, p_actor_id
  );

  RETURN v_closure;
END;
$$;

-- 7. Atomic renewal workflow (requires old loan closed first, or settles & closes inside transaction)
CREATE OR REPLACE FUNCTION public.renew_loan(
  p_old_loan_id UUID,
  p_new_plan_id UUID,
  p_renewal_date DATE,
  p_settlement_amount NUMERIC(14,2) DEFAULT 0,
  p_adjustment_amount NUMERIC(14,2) DEFAULT 0,
  p_adjustment_reason TEXT DEFAULT NULL,
  p_payment_mode TEXT DEFAULT 'CASH',
  p_payment_reference TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS public.loan_renewals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_loan public.loans%ROWTYPE;
  v_closure public.loan_closures%ROWTYPE;
  v_new_loan public.loans%ROWTYPE;
  v_renewal public.loan_renewals%ROWTYPE;
BEGIN
  SELECT * INTO v_old_loan FROM public.loans WHERE id = p_old_loan_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOAN_NOT_FOUND: Old loan not found';
  END IF;

  IF v_old_loan.status = 'ACTIVE' THEN
    -- Settle & close old loan atomically first
    v_closure := public.close_or_preclose_loan(
      p_loan_id := p_old_loan_id,
      p_closure_type := CASE WHEN v_old_loan.remaining_contractual_repayment = p_settlement_amount AND p_adjustment_amount = 0 THEN 'FULL_COMPLETION' ELSE 'PRECLOSURE' END,
      p_closure_date := p_renewal_date,
      p_settlement_amount := p_settlement_amount,
      p_adjustment_amount := p_adjustment_amount,
      p_adjustment_reason := p_adjustment_reason,
      p_payment_mode := p_payment_mode,
      p_payment_reference := p_payment_reference,
      p_remarks := COALESCE(p_notes, 'Closed as part of renewal'),
      p_actor_id := p_actor_id,
      p_idempotency_key := 'RENEW-CLOSE-' || p_old_loan_id::TEXT
    );
  ELSE
    SELECT * INTO v_closure FROM public.loan_closures WHERE loan_id = p_old_loan_id;
  END IF;

  v_new_loan := public.create_loan_with_schedule(
    p_customer_id := v_old_loan.customer_id,
    p_plan_id := p_new_plan_id,
    p_start_date := p_renewal_date,
    p_notes := COALESCE(p_notes, 'Renewed from ' || v_old_loan.loan_code),
    p_actor_id := p_actor_id
  );

  INSERT INTO public.loan_renewals (
    customer_id, old_loan_id, new_loan_id, closure_id,
    renewal_date, notes, created_by
  )
  VALUES (
    v_old_loan.customer_id, p_old_loan_id, v_new_loan.id, v_closure.id,
    p_renewal_date, p_notes, p_actor_id
  )
  RETURNING * INTO v_renewal;

  INSERT INTO public.audit_logs (
    entity_type, entity_id, action, new_value, reason,
    customer_id, loan_id, actor_profile_id
  )
  VALUES (
    'LOAN_RENEWAL', v_renewal.id, 'LOAN_RENEWED',
    to_jsonb(v_renewal), COALESCE(p_notes, 'Loan renewed'),
    v_old_loan.customer_id, v_new_loan.id, p_actor_id
  );

  RETURN v_renewal;
END;
$$;
