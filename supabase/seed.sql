-- ============================================================================
-- seed.sql (OPTIONAL DEMO DATA - DO NOT RUN IN PRODUCTION)
-- ============================================================================
-- Purpose: Populates sample customers, an active loan, sample collection
--          schedules, and sample payments strictly for local/staging testing.
-- Warning: Production environments must ONLY run 001..006 (or setup.sql).
-- ============================================================================

DO $$
DECLARE
  v_cust1 UUID;
  v_cust2 UUID;
  v_cust3 UUID;
  v_plan40 UUID;
  v_plan30 UUID;
  v_loan1 UUID;
  v_loan2 UUID;
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
BEGIN
  -- Ensure loan plans exist
  SELECT id INTO v_plan40 FROM public.loan_plans WHERE plan_code = 'PLAN-40K-60D';
  SELECT id INTO v_plan30 FROM public.loan_plans WHERE plan_code = 'PLAN-30K-50D';

  IF v_plan40 IS NULL OR v_plan30 IS NULL THEN
    RAISE EXCEPTION 'Run 006_seed_loan_plans.sql before running seed.sql';
  END IF;

  -- Insert sample customers if none exist
  IF NOT EXISTS (SELECT 1 FROM public.customers) THEN
    INSERT INTO public.customers (full_name, mobile_number, address, registration_date, notes)
    VALUES
      ('राहुल पाटील', '9876543210', 'शिवाजी नगर, पुणे', v_today - 10, 'नमुना ग्राहक १')
    RETURNING id INTO v_cust1;

    INSERT INTO public.customers (full_name, mobile_number, address, registration_date, notes)
    VALUES
      ('सुरेश मोरे', '9822011223', 'कोथरूड, पुणे', v_today - 8, 'नमुना ग्राहक २')
    RETURNING id INTO v_cust2;

    INSERT INTO public.customers (full_name, mobile_number, address, registration_date, notes)
    VALUES
      ('अमित जाधव', '9765432109', 'हडपसर, पुणे', v_today - 5, 'नमुना ग्राहक ३')
    RETURNING id INTO v_cust3;

    -- Create sample loans via atomic RPC
    SELECT id INTO v_loan1 FROM public.create_loan_with_schedule(
      v_cust1, v_plan40, v_today - 5, 'Demo Loan 1', NULL
    );

    SELECT id INTO v_loan2 FROM public.create_loan_with_schedule(
      v_cust2, v_plan30, v_today - 3, 'Demo Loan 2', NULL
    );

    -- Post sample payments (full + partial)
    PERFORM public.post_payment_transaction(
      p_loan_id := v_loan1,
      p_payment_date := v_today - 5,
      p_amount := 1000.00,
      p_payment_mode := 'CASH',
      p_payment_channel := 'WEB',
      p_idempotency_key := 'DEMO-TXN-1',
      p_notes := 'Demo full payment Day 1'
    );

    PERFORM public.post_payment_transaction(
      p_loan_id := v_loan1,
      p_payment_date := v_today - 4,
      p_amount := 500.00,
      p_payment_mode := 'UPI',
      p_payment_channel := 'WEB',
      p_idempotency_key := 'DEMO-TXN-2',
      p_notes := 'Demo partial payment Day 2'
    );

    PERFORM public.post_payment_transaction(
      p_loan_id := v_loan2,
      p_payment_date := v_today - 3,
      p_amount := 900.00,
      p_payment_mode := 'CASH',
      p_payment_channel := 'TELEGRAM',
      p_idempotency_key := 'DEMO-TXN-3',
      p_notes := 'Demo Telegram payment'
    );
  END IF;
END $$;
