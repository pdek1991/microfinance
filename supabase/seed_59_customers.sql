-- ============================================================================
-- seed_59_customers.sql
-- Bulk import of 59 customers & their loans from the ledger sheet
-- Run this in Supabase SQL Editor AFTER running reset_and_update_schema.sql
-- ============================================================================

DO $$
DECLARE
  v_admin_id UUID;
  v_plan_40k_60d UUID;
  v_plan_20k_60d UUID;
  v_plan_30k_50d UUID;
  v_plan_10k_50d UUID;
  v_plan_30k_60d UUID;
  v_rec RECORD;
  v_customer_id UUID;
  v_plan_id UUID;
BEGIN
  -- 1. Pick first active ADMIN (pdek or dmkadam)
  SELECT id INTO v_admin_id
  FROM public.profiles
  WHERE role = 'ADMIN' AND is_active = true
  ORDER BY created_at ASC
  LIMIT 1;

  -- 2. Ensure Loan Plans exist
  INSERT INTO public.loan_plans (
    plan_uid, plan_code, name, name_mr, duration_days,
    principal_amount, daily_installment, total_contractual_repayment,
    is_active, created_by, updated_by
  )
  VALUES
    ('', 'PLAN-40K-60D', '40K Plan (60 Days)', '₹40,000 योजना (60 दिवस)', 60, 40000, 1000, 60000, true, v_admin_id, v_admin_id),
    ('', 'PLAN-20K-60D', '20K Plan (60 Days)', '₹20,000 योजना (60 दिवस)', 60, 20000, 500, 30000, true, v_admin_id, v_admin_id),
    ('', 'PLAN-30K-50D', '30K Plan (50 Days)', '₹30,000 योजना (50 दिवस)', 50, 30000, 900, 45000, true, v_admin_id, v_admin_id),
    ('', 'PLAN-10K-50D', '10K Plan (50 Days)', '₹10,000 योजना (50 दिवस)', 50, 10000, 300, 15000, true, v_admin_id, v_admin_id),
    ('', 'PLAN-30K-60D', '30K Plan (60 Days / 500 Daily)', '₹30,000 योजना (60 दिवस / ₹500)', 60, 30000, 500, 30000, true, v_admin_id, v_admin_id)
  ON CONFLICT (plan_code) DO NOTHING;

  SELECT id INTO v_plan_40k_60d FROM public.loan_plans WHERE plan_code = 'PLAN-40K-60D' LIMIT 1;
  SELECT id INTO v_plan_20k_60d FROM public.loan_plans WHERE plan_code = 'PLAN-20K-60D' LIMIT 1;
  SELECT id INTO v_plan_30k_50d FROM public.loan_plans WHERE plan_code = 'PLAN-30K-50D' LIMIT 1;
  SELECT id INTO v_plan_10k_50d FROM public.loan_plans WHERE plan_code = 'PLAN-10K-50D' LIMIT 1;
  SELECT id INTO v_plan_30k_60d FROM public.loan_plans WHERE plan_code = 'PLAN-30K-60D' LIMIT 1;

  -- 3. Insert all 59 customers and originate their loans + daily schedules
  FOR v_rec IN
    SELECT * FROM (
      VALUES
        (1,  'गणेश पांचाळ',       DATE '2026-11-07', 60, 40000::NUMERIC, 1000::NUMERIC, 60000::NUMERIC),
        (2,  'विजय भालेराव',      DATE '2026-11-07', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (3,  'रवि यादव',          DATE '2026-11-10', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (4,  'अप्रीत पटेल',        DATE '2026-11-12', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (5,  'रामा चौगुले',       DATE '2026-10-18', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (6,  'प्रज्वल मस्के',       DATE '2026-12-03', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (7,  'प्रथमेश सुर्यवंशी',   DATE '2026-12-08', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (8,  'राहुल मस्के',        DATE '2026-12-06', 50, 30000::NUMERIC,  900::NUMERIC, 45000::NUMERIC),
        (9,  'गणेश येडे',         DATE '2026-12-08', 60, 40000::NUMERIC, 1000::NUMERIC, 60000::NUMERIC),
        (10, 'करण डोंगरे',        DATE '2026-12-04', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (11, 'कैलास दास',         DATE '2026-10-31', 60, 40000::NUMERIC, 1000::NUMERIC, 60000::NUMERIC),
        (12, 'अकबर शेख',          DATE '2026-12-04', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (13, 'सुशांत चव्हाण',      DATE '2026-12-04', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (14, 'विकास काळे',        DATE '2026-12-15', 60, 40000::NUMERIC, 1000::NUMERIC, 60000::NUMERIC),
        (15, 'हेमंत भोसले',       DATE '2026-12-15', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (16, 'रोहीत गायकवाड',     DATE '2026-12-15', 60, 40000::NUMERIC, 1000::NUMERIC, 60000::NUMERIC),
        (17, 'मयुर जाधव',         DATE '2026-11-15', 50, 10000::NUMERIC,  300::NUMERIC, 15000::NUMERIC),
        (18, 'गणेश चव्हाण',       DATE '2026-11-15', 50, 10000::NUMERIC,  300::NUMERIC, 15000::NUMERIC),
        (19, 'शुभम कोकणे',        DATE '2026-11-15', 50, 10000::NUMERIC,  300::NUMERIC, 15000::NUMERIC),
        (20, 'कपील रणदीवे',       DATE '2026-11-17', 50, 10000::NUMERIC,  300::NUMERIC, 15000::NUMERIC),
        (21, 'आकाश झेंडे',        DATE '2026-11-17', 50, 10000::NUMERIC,  300::NUMERIC, 15000::NUMERIC),
        (22, 'संकेत जगताप',       DATE '2026-11-18', 50, 10000::NUMERIC,  300::NUMERIC, 15000::NUMERIC),
        (23, 'शाम लटके',          DATE '2026-11-20', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (24, 'नितीन फुले',        DATE '2026-11-21', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (25, 'राजविर चांदणे',      DATE '2026-11-22', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (26, 'आर्यन जाधव',        DATE '2026-11-26', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (27, 'अमोल थोरात',        DATE '2026-11-20', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (28, 'प्रविन कुंभार',       DATE '2026-11-24', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (29, 'सागर वाडकर',        DATE '2026-11-25', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (30, 'तुषार हजारे',       DATE '2026-11-27', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (31, 'मनोज पाटील',        DATE '2026-11-27', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (32, 'पुरुषोत्तम सुर्वे',    DATE '2026-11-27', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (33, 'ऋषीकेश तोरणे',      DATE '2026-11-27', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (34, 'अभीषेक ताजने',      DATE '2026-11-27', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (35, 'विनोद सुरवसे',      DATE '2026-11-30', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (36, 'शरद बलादे',         DATE '2026-11-30', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (37, 'सौरभ बगाडे',        DATE '2026-11-30', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (38, 'महेश बोराडे',       DATE '2026-12-02', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (39, 'सुभान लोहार',       DATE '2026-12-02', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (40, 'गोविंद निखाते',      DATE '2026-12-02', 50, 10000::NUMERIC,  300::NUMERIC, 15000::NUMERIC),
        (41, 'रमेश विराजदार',     DATE '2026-12-06', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (42, 'ओंकार मलजी',        DATE '2026-12-08', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (43, 'स्वपनिल साळुंखे',    DATE '2026-12-08', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (44, 'अथर्व खरात',        DATE '2026-12-08', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (45, 'बाळाजी शेळके',      DATE '2026-12-08', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (46, 'नवनाथ सकट',         DATE '2026-12-08', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (47, 'रोहीत माळी',        DATE '2026-12-09', 60, 30000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (48, 'राजकुमार शर्मा',     DATE '2026-12-11', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (49, 'अर्जुन राठोड',       DATE '2026-12-11', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (50, 'रविंद्र सोनगीर',     DATE '2026-12-11', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (51, 'सागर लोणकर',        DATE '2026-12-11', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (52, 'महाविर कांबळे',      DATE '2026-12-11', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (53, 'साईनाथ गावंडे',     DATE '2026-12-11', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (54, 'वैभव गोरे',         DATE '2026-12-12', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (55, 'गौरव पोटे',         DATE '2026-12-12', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (56, 'मणीष पांडे',        DATE '2026-12-12', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (57, 'प्रमोद गोफणे',       DATE '2026-12-12', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (58, 'निखील जोशी',        DATE '2026-12-16', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC),
        (59, 'किशोर चव्हाण',       DATE '2026-12-16', 60, 20000::NUMERIC,  500::NUMERIC, 30000::NUMERIC)
    ) AS t(sr_no, full_name, start_date, duration_days, principal_amount, daily_installment, total_repayment)
  LOOP
    SELECT id INTO v_customer_id
    FROM public.customers
    WHERE LOWER(TRIM(full_name)) = LOWER(TRIM(v_rec.full_name))
    LIMIT 1;

    IF v_customer_id IS NULL THEN
      INSERT INTO public.customers (
        full_name, mobile_number, address, registration_date, status, created_by, updated_by
      )
      VALUES (
        TRIM(v_rec.full_name), '', '', v_rec.start_date, 'ACTIVE', v_admin_id, v_admin_id
      )
      RETURNING id INTO v_customer_id;
    END IF;

    -- Skip if customer already has an ACTIVE loan
    IF NOT EXISTS (
      SELECT 1 FROM public.loans WHERE customer_id = v_customer_id AND status = 'ACTIVE'
    ) THEN
      v_plan_id := CASE
        WHEN v_rec.principal_amount = 40000 AND v_rec.duration_days = 60 THEN v_plan_40k_60d
        WHEN v_rec.principal_amount = 20000 AND v_rec.duration_days = 60 THEN v_plan_20k_60d
        WHEN v_rec.principal_amount = 30000 AND v_rec.duration_days = 50 THEN v_plan_30k_50d
        WHEN v_rec.principal_amount = 10000 AND v_rec.duration_days = 50 THEN v_plan_10k_50d
        WHEN v_rec.principal_amount = 30000 AND v_rec.duration_days = 60 THEN v_plan_30k_60d
        ELSE NULL
      END;

      PERFORM public.create_loan_with_schedule(
        p_customer_id := v_customer_id,
        p_plan_id := v_plan_id,
        p_start_date := v_rec.start_date,
        p_notes := 'Imported from ledger sheet (Sr. ' || v_rec.sr_no::TEXT || ')',
        p_actor_id := v_admin_id,
        p_principal_amount := v_rec.principal_amount,
        p_daily_installment := v_rec.daily_installment,
        p_duration_days := v_rec.duration_days,
        p_total_repayment := v_rec.total_repayment,
        p_historical_received := 0
      );
    END IF;
  END LOOP;
END $$;
