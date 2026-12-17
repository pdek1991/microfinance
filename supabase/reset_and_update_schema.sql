-- ============================================================================
-- reset_and_update_schema.sql
-- SEPARATE CLEANUP + FRESH SCHEMA SETUP SCRIPT FOR SUPABASE SQL EDITOR
--
-- What this script does:
-- 1. Drops all obsolete Telegram, Batch, and Settings tables/sequences.
-- 2. Drops and recreates updated application tables cleanly (wipes old user/loan data to start fresh).
-- 3. Creates updated indexes, atomic RPC functions, triggers, and Admin-only write RLS policies.
-- 4. Seeds the two Admin users:
--      - username: pdek    | password: admin
--      - username: dmkadam | password: dmkadam
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- STEP 1: DROP OBSOLETE & OLD TABLES TO START FRESH
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

DROP TABLE IF EXISTS public.telegram_notification_logs CASCADE;
DROP TABLE IF EXISTS public.telegram_processed_messages CASCADE;
DROP TABLE IF EXISTS public.telegram_authorized_users CASCADE;
DROP TABLE IF EXISTS public.telegram_authorized_groups CASCADE;
DROP TABLE IF EXISTS public.collection_batch_entries CASCADE;
DROP TABLE IF EXISTS public.collection_batches CASCADE;
DROP TABLE IF EXISTS public.application_settings CASCADE;

DROP TABLE IF EXISTS public.audit_logs CASCADE;
DROP TABLE IF EXISTS public.financial_adjustments CASCADE;
DROP TABLE IF EXISTS public.loan_renewals CASCADE;
DROP TABLE IF EXISTS public.loan_closures CASCADE;
DROP TABLE IF EXISTS public.payment_reversals CASCADE;
DROP TABLE IF EXISTS public.payment_transactions CASCADE;
DROP TABLE IF EXISTS public.daily_collection_approvals CASCADE;
DROP TABLE IF EXISTS public.collection_schedules CASCADE;
DROP TABLE IF EXISTS public.loans CASCADE;
DROP TABLE IF EXISTS public.loan_plans CASCADE;
DROP TABLE IF EXISTS public.customers CASCADE;
DROP TABLE IF EXISTS public.profiles CASCADE;

DROP SEQUENCE IF EXISTS seq_batch_code CASCADE;
DROP SEQUENCE IF EXISTS seq_customer_code CASCADE;
DROP SEQUENCE IF EXISTS seq_loan_code CASCADE;
DROP SEQUENCE IF EXISTS seq_loan_plan_uid CASCADE;
DROP SEQUENCE IF EXISTS seq_txn_code CASCADE;
DROP SEQUENCE IF EXISTS seq_reversal_code CASCADE;
DROP SEQUENCE IF EXISTS seq_closure_code CASCADE;
DROP SEQUENCE IF EXISTS seq_adjustment_code CASCADE;

-- Wipe previous auth users so only fresh seeded admins exist
DELETE FROM auth.users;

-- ----------------------------------------------------------------------------
-- STEP 2: SEQUENCES & CLEAN TABLES
-- ----------------------------------------------------------------------------
CREATE SEQUENCE seq_customer_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE seq_loan_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE seq_loan_plan_uid START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE seq_txn_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE seq_reversal_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE seq_closure_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE seq_adjustment_code START WITH 1 INCREMENT BY 1;

-- 1. profiles (Admin-only write; non-admin roles are strictly read-only)
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT UNIQUE,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'GUEST' CHECK (role IN ('ADMIN', 'VIEWER', 'GUEST')),
  password_hash TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. customers (Unique full_name enforced; mobile/address optional for quick mobile entry)
CREATE TABLE public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_code TEXT UNIQUE NOT NULL DEFAULT ('CUST-' || LPAD(nextval('seq_customer_code')::TEXT, 4, '0')),
  full_name TEXT NOT NULL,
  mobile_number TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  registration_date DATE NOT NULL DEFAULT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE,
  reference_id TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  created_by UUID REFERENCES public.profiles(id),
  updated_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. loan_plans (Unique name, unique code, duration 30/45/60/custom, auto alphanumeric plan_uid based on duration)
CREATE TABLE public.loan_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_uid TEXT UNIQUE NOT NULL,
  plan_code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  name_mr TEXT NOT NULL,
  duration_days INTEGER NOT NULL CHECK (duration_days > 0),
  principal_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (principal_amount >= 0),
  daily_installment NUMERIC(14,2) NOT NULL CHECK (daily_installment > 0),
  total_contractual_repayment NUMERIC(14,2) NOT NULL CHECK (total_contractual_repayment > 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id),
  updated_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. loans (Supports multiple historical/renewed terms per customer; at most 1 ACTIVE loan at a time)
CREATE TABLE public.loans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_code TEXT UNIQUE NOT NULL DEFAULT ('LN-' || LPAD(nextval('seq_loan_code')::TEXT, 4, '0')),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  plan_id UUID REFERENCES public.loan_plans(id) ON DELETE RESTRICT,
  term_number INTEGER NOT NULL DEFAULT 1 CHECK (term_number > 0),
  plan_name_snapshot TEXT NOT NULL,
  principal_amount NUMERIC(14,2) NOT NULL CHECK (principal_amount > 0),
  daily_installment NUMERIC(14,2) NOT NULL CHECK (daily_installment > 0),
  duration_days INTEGER NOT NULL CHECK (duration_days > 0),
  total_contractual_repayment NUMERIC(14,2) NOT NULL CHECK (total_contractual_repayment > 0),
  total_actual_received NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_actual_received >= 0),
  total_approved_adjustments NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_approved_adjustments >= 0),
  remaining_contractual_repayment NUMERIC(14,2) NOT NULL CHECK (remaining_contractual_repayment >= 0),
  start_date DATE NOT NULL,
  expected_end_date DATE NOT NULL,
  closed_date DATE,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED', 'PRECLOSED', 'CANCELLED')),
  notes TEXT,
  is_overridden BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES public.profiles(id),
  updated_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. collection_schedules
CREATE TABLE public.collection_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id UUID NOT NULL REFERENCES public.loans(id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  day_number INTEGER NOT NULL CHECK (day_number > 0),
  scheduled_date DATE NOT NULL,
  expected_amount NUMERIC(14,2) NOT NULL CHECK (expected_amount >= 0),
  actual_received_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (actual_received_amount >= 0),
  running_contractual_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'PARTIALLY_PAID', 'MISSED', 'CANCELLED', 'REVERSED')),
  is_overridden BOOLEAN NOT NULL DEFAULT false,
  is_auto_filled BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  marked_missed_by UUID REFERENCES public.profiles(id),
  marked_missed_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id),
  updated_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_schedule_loan_day UNIQUE (loan_id, day_number),
  CONSTRAINT uq_schedule_loan_date UNIQUE (loan_id, scheduled_date)
);

-- 6. daily_collection_approvals (Tracks whether admin approved a date's daily collection)
CREATE TABLE public.daily_collection_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_date DATE UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED')),
  total_expected NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_collected NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_loans_count INTEGER NOT NULL DEFAULT 0,
  received_count INTEGER NOT NULL DEFAULT 0,
  not_received_count INTEGER NOT NULL DEFAULT 0,
  approved_by UUID REFERENCES public.profiles(id),
  approved_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. payment_transactions (Immutable financial ledger; no Telegram columns)
CREATE TABLE public.payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  txn_code TEXT UNIQUE NOT NULL DEFAULT ('TXN-' || LPAD(nextval('seq_txn_code')::TEXT, 5, '0')),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  loan_id UUID NOT NULL REFERENCES public.loans(id) ON DELETE RESTRICT,
  schedule_id UUID REFERENCES public.collection_schedules(id) ON DELETE RESTRICT,
  payment_date DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_mode TEXT NOT NULL DEFAULT 'CASH' CHECK (payment_mode IN ('CASH', 'UPI', 'BANK_TRANSFER', 'OTHER')),
  payment_channel TEXT NOT NULL DEFAULT 'WEB' CHECK (
    payment_channel IN ('WEB', 'AUTO_DAILY', 'CLOSURE', 'HISTORICAL_OPENING', 'HISTORICAL_CORRECTION')
  ),
  is_additional_payment BOOLEAN NOT NULL DEFAULT false,
  additional_payment_reason TEXT,
  external_reference TEXT,
  idempotency_key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMMITTED' CHECK (status IN ('COMMITTED', 'REVERSED')),
  entered_by UUID REFERENCES public.profiles(id),
  approved_by UUID REFERENCES public.profiles(id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. payment_reversals
CREATE TABLE public.payment_reversals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reversal_code TEXT UNIQUE NOT NULL DEFAULT ('REV-' || LPAD(nextval('seq_reversal_code')::TEXT, 5, '0')),
  original_transaction_id UUID UNIQUE NOT NULL REFERENCES public.payment_transactions(id) ON DELETE RESTRICT,
  loan_id UUID NOT NULL REFERENCES public.loans(id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  reversed_amount NUMERIC(14,2) NOT NULL CHECK (reversed_amount > 0),
  reason TEXT NOT NULL,
  reversed_by UUID NOT NULL REFERENCES public.profiles(id),
  approved_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. loan_closures
CREATE TABLE public.loan_closures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  closure_code TEXT UNIQUE NOT NULL DEFAULT ('CLS-' || LPAD(nextval('seq_closure_code')::TEXT, 4, '0')),
  loan_id UUID UNIQUE NOT NULL REFERENCES public.loans(id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  closure_type TEXT NOT NULL CHECK (closure_type IN ('FULL_COMPLETION', 'PRECLOSURE', 'CANCELLED')),
  closure_date DATE NOT NULL,
  total_contractual_repayment NUMERIC(14,2) NOT NULL,
  total_received_before_closure NUMERIC(14,2) NOT NULL,
  outstanding_before_closure NUMERIC(14,2) NOT NULL,
  settlement_amount_received NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (settlement_amount_received >= 0),
  adjustment_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (adjustment_amount >= 0),
  settlement_transaction_id UUID REFERENCES public.payment_transactions(id) ON DELETE RESTRICT,
  payment_mode TEXT CHECK (payment_mode IN ('CASH', 'UPI', 'BANK_TRANSFER', 'OTHER')),
  payment_reference TEXT,
  remarks TEXT,
  closed_by UUID NOT NULL REFERENCES public.profiles(id),
  approved_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. loan_renewals
CREATE TABLE public.loan_renewals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  old_loan_id UUID UNIQUE NOT NULL REFERENCES public.loans(id) ON DELETE RESTRICT,
  new_loan_id UUID UNIQUE NOT NULL REFERENCES public.loans(id) ON DELETE RESTRICT,
  closure_id UUID REFERENCES public.loan_closures(id) ON DELETE RESTRICT,
  renewal_date DATE NOT NULL,
  notes TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. financial_adjustments
CREATE TABLE public.financial_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  adjustment_code TEXT UNIQUE NOT NULL DEFAULT ('ADJ-' || LPAD(nextval('seq_adjustment_code')::TEXT, 4, '0')),
  loan_id UUID NOT NULL REFERENCES public.loans(id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  adjustment_type TEXT NOT NULL CHECK (
    adjustment_type IN ('SETTLEMENT_DISCOUNT', 'PRECLOSURE_WAIVER', 'CORRECTION_CREDIT', 'CORRECTION_DEBIT')
  ),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  requested_by UUID NOT NULL REFERENCES public.profiles(id),
  approved_by UUID REFERENCES public.profiles(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. audit_logs (Immutable trail of every manual and automatic action)
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL,
  entity_id UUID,
  action TEXT NOT NULL,
  field_name TEXT,
  original_value JSONB,
  new_value JSONB,
  reason TEXT,
  customer_id UUID REFERENCES public.customers(id),
  loan_id UUID REFERENCES public.loans(id),
  actor_profile_id UUID REFERENCES public.profiles(id),
  actor_role TEXT,
  approval_details JSONB,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- STEP 3: INDEXES & UNIQUE CONSTRAINTS
-- ----------------------------------------------------------------------------
-- Enforce unique customer name (case-insensitive, trimmed)
CREATE UNIQUE INDEX idx_customers_unique_name
  ON public.customers (LOWER(TRIM(full_name)));

-- Enforce unique loan plan name (case-insensitive, trimmed)
CREATE UNIQUE INDEX idx_loan_plans_unique_name
  ON public.loan_plans (LOWER(TRIM(name)));

-- Enforce at most ONE ACTIVE loan per customer
CREATE UNIQUE INDEX idx_one_active_loan_per_customer
  ON public.loans (customer_id)
  WHERE status = 'ACTIVE';

CREATE INDEX idx_customers_code ON public.customers (customer_code);
CREATE INDEX idx_customers_mobile ON public.customers (mobile_number);
CREATE INDEX idx_customers_status ON public.customers (status);

CREATE INDEX idx_loans_customer_id ON public.loans (customer_id);
CREATE INDEX idx_loans_status ON public.loans (status);
CREATE INDEX idx_loans_code ON public.loans (loan_code);
CREATE INDEX idx_loans_start_date ON public.loans (start_date);
CREATE INDEX idx_loans_term ON public.loans (customer_id, term_number);

CREATE INDEX idx_schedules_loan_id ON public.collection_schedules (loan_id);
CREATE INDEX idx_schedules_customer_id ON public.collection_schedules (customer_id);
CREATE INDEX idx_schedules_scheduled_date ON public.collection_schedules (scheduled_date);
CREATE INDEX idx_schedules_status ON public.collection_schedules (status);
CREATE INDEX idx_schedules_date_status ON public.collection_schedules (scheduled_date, status);

CREATE INDEX idx_daily_approvals_date ON public.daily_collection_approvals (collection_date DESC);

CREATE INDEX idx_payments_loan_date ON public.payment_transactions (loan_id, payment_date);
CREATE INDEX idx_payments_customer_date ON public.payment_transactions (customer_id, payment_date);
CREATE INDEX idx_payments_status ON public.payment_transactions (status);
CREATE INDEX idx_payments_created_at ON public.payment_transactions (created_at DESC);

CREATE INDEX idx_reversals_loan_id ON public.payment_reversals (loan_id);
CREATE INDEX idx_closures_customer_id ON public.loan_closures (customer_id);
CREATE INDEX idx_adjustments_loan_id ON public.financial_adjustments (loan_id);
CREATE INDEX idx_renewals_customer_id ON public.loan_renewals (customer_id);

CREATE INDEX idx_audit_entity ON public.audit_logs (entity_type, entity_id);
CREATE INDEX idx_audit_loan_id ON public.audit_logs (loan_id);
CREATE INDEX idx_audit_customer_id ON public.audit_logs (customer_id);
CREATE INDEX idx_audit_created_at ON public.audit_logs (created_at DESC);

-- ----------------------------------------------------------------------------
-- STEP 4: FUNCTIONS & RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ist_today()
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
$$;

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

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_active = true
  );
$$;

-- Verify username/email + password against pgcrypto bcrypt hash
CREATE OR REPLACE FUNCTION public.verify_user_password(
  p_identifier TEXT,
  p_password TEXT
)
RETURNS TABLE (
  id UUID,
  username TEXT,
  full_name TEXT,
  email TEXT,
  role TEXT,
  is_active BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT
    p.id,
    p.username,
    p.full_name,
    p.email,
    p.role,
    p.is_active
  FROM public.profiles p
  WHERE (
    LOWER(COALESCE(p.username, '')) = LOWER(TRIM(p_identifier))
    OR LOWER(p.email) = LOWER(TRIM(p_identifier))
  )
    AND p.is_active = true
    AND p.password_hash IS NOT NULL
    AND p.password_hash = crypt(p_password, p.password_hash)
  LIMIT 1;
$$;

-- Auto-assign alphanumeric plan_uid based on duration_days (e.g. LP30D0001, LP45D0002)
CREATE OR REPLACE FUNCTION public.assign_loan_plan_uid()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.plan_uid IS NULL OR TRIM(NEW.plan_uid) = '' THEN
    NEW.plan_uid := 'LP' || NEW.duration_days::TEXT || 'D' || LPAD(UPPER(to_hex(nextval('seq_loan_plan_uid'))), 4, '0');
  END IF;
  NEW.plan_code := UPPER(TRIM(NEW.plan_code));
  NEW.name := TRIM(NEW.name);
  IF NEW.name_mr IS NULL OR TRIM(NEW.name_mr) = '' THEN
    NEW.name_mr := NEW.name;
  END IF;
  RETURN NEW;
END;
$$;

-- Recalculate loan and schedule derived balances strictly from committed transactions & approved adjustments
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

-- Generate daily schedules for active loans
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

-- Atomic loan creation with optional historical received recovery
CREATE OR REPLACE FUNCTION public.create_loan_with_schedule(
  p_customer_id UUID,
  p_plan_id UUID DEFAULT NULL,
  p_start_date DATE DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL,
  p_principal_amount NUMERIC(14,2) DEFAULT NULL,
  p_daily_installment NUMERIC(14,2) DEFAULT NULL,
  p_duration_days INTEGER DEFAULT NULL,
  p_total_repayment NUMERIC(14,2) DEFAULT NULL,
  p_plan_name TEXT DEFAULT NULL,
  p_historical_received NUMERIC(14,2) DEFAULT 0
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
  v_term_number INTEGER;
  v_principal NUMERIC(14,2);
  v_daily NUMERIC(14,2);
  v_duration INTEGER;
  v_total NUMERIC(14,2);
  v_plan_name TEXT;
  v_start DATE;
  v_loan public.loans%ROWTYPE;
  v_remaining_hist NUMERIC(14,2);
  v_sched RECORD;
  v_pay_amt NUMERIC(14,2);
  v_final_rem NUMERIC(14,2);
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

  IF p_plan_id IS NOT NULL THEN
    SELECT * INTO v_plan FROM public.loan_plans WHERE id = p_plan_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PLAN_NOT_FOUND: Loan plan does not exist';
    END IF;
    v_principal := COALESCE(p_principal_amount, NULLIF(v_plan.principal_amount, 0), v_plan.total_contractual_repayment);
    v_daily := COALESCE(p_daily_installment, v_plan.daily_installment);
    v_duration := COALESCE(p_duration_days, v_plan.duration_days);
    v_total := COALESCE(p_total_repayment, v_plan.total_contractual_repayment);
    v_plan_name := COALESCE(NULLIF(TRIM(p_plan_name), ''), v_plan.name);
  ELSE
    IF p_principal_amount IS NULL OR p_daily_installment IS NULL OR p_duration_days IS NULL THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Principal, daily installment, and duration are required';
    END IF;
    v_principal := p_principal_amount;
    v_daily := p_daily_installment;
    v_duration := p_duration_days;
    v_total := COALESCE(p_total_repayment, v_daily * v_duration);
    v_plan_name := COALESCE(NULLIF(TRIM(p_plan_name), ''), v_duration::TEXT || ' Days Plan');
  END IF;

  v_start := COALESCE(p_start_date, public.ist_today());

  SELECT COALESCE(MAX(term_number), 0) + 1
  INTO v_term_number
  FROM public.loans
  WHERE customer_id = p_customer_id;

  INSERT INTO public.loans (
    customer_id, plan_id, term_number, plan_name_snapshot,
    principal_amount, daily_installment, duration_days,
    total_contractual_repayment, total_actual_received,
    total_approved_adjustments, remaining_contractual_repayment,
    start_date, expected_end_date, status, notes,
    created_by, updated_by
  )
  VALUES (
    p_customer_id, p_plan_id, v_term_number, v_plan_name,
    v_principal, v_daily, v_duration,
    v_total, 0, 0, v_total,
    v_start, v_start + (v_duration - 1), 'ACTIVE', p_notes,
    p_actor_id, p_actor_id
  )
  RETURNING * INTO v_loan;

  PERFORM public.generate_daily_schedules(v_loan.id, p_actor_id);

  -- Apply historical received opening amount across earliest schedule days
  v_remaining_hist := GREATEST(0, COALESCE(p_historical_received, 0));
  IF v_remaining_hist > 0 THEN
    FOR v_sched IN
      SELECT * FROM public.collection_schedules
      WHERE loan_id = v_loan.id
      ORDER BY day_number ASC
    LOOP
      EXIT WHEN v_remaining_hist <= 0;

      IF v_sched.day_number = v_duration THEN
        v_pay_amt := v_remaining_hist;
      ELSE
        v_pay_amt := LEAST(v_remaining_hist, v_sched.expected_amount);
      END IF;

      IF v_pay_amt > 0 THEN
        INSERT INTO public.payment_transactions (
          customer_id, loan_id, schedule_id, payment_date, amount,
          payment_mode, payment_channel, idempotency_key, status,
          entered_by, approved_by, notes
        )
        VALUES (
          p_customer_id, v_loan.id, v_sched.id, v_sched.scheduled_date, v_pay_amt,
          'CASH', 'HISTORICAL_OPENING',
          'HIST-' || v_loan.id::TEXT || '-' || v_sched.day_number::TEXT,
          'COMMITTED', p_actor_id, p_actor_id, 'Historical opening recovery'
        )
        ON CONFLICT (idempotency_key) DO NOTHING;

        v_remaining_hist := v_remaining_hist - v_pay_amt;
      END IF;
    END LOOP;

    SELECT remaining_contractual_repayment INTO v_final_rem
    FROM public.recalculate_loan_balances(v_loan.id);

    IF v_final_rem = 0 THEN
      UPDATE public.loans
      SET status = 'COMPLETED',
          closed_date = LEAST(v_loan.expected_end_date, public.ist_today()),
          updated_by = p_actor_id,
          updated_at = NOW()
      WHERE id = v_loan.id;
    END IF;
  END IF;

  SELECT * INTO v_loan FROM public.loans WHERE id = v_loan.id;

  INSERT INTO public.audit_logs (
    entity_type, entity_id, action, new_value, reason,
    customer_id, loan_id, actor_profile_id
  )
  VALUES (
    'LOAN', v_loan.id, 'LOAN_CREATED',
    to_jsonb(v_loan),
    COALESCE(p_notes, CASE WHEN COALESCE(p_historical_received, 0) > 0 THEN 'Historical loan onboarded' ELSE 'New loan originated' END),
    p_customer_id, v_loan.id, p_actor_id
  );

  RETURN v_loan;
END;
$$;

-- Atomic payment posting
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
  v_rem NUMERIC(14,2);
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Payment amount must be greater than zero';
  END IF;

  v_idem_key := COALESCE(NULLIF(TRIM(p_idempotency_key), ''), gen_random_uuid()::TEXT);

  SELECT * INTO v_existing_idem
  FROM public.payment_transactions
  WHERE idempotency_key = v_idem_key;

  IF FOUND THEN
    RETURN v_existing_idem;
  END IF;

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

  SELECT * INTO v_schedule
  FROM public.collection_schedules
  WHERE loan_id = p_loan_id AND scheduled_date = p_payment_date
  LIMIT 1;

  INSERT INTO public.payment_transactions (
    customer_id, loan_id, schedule_id, payment_date, amount,
    payment_mode, payment_channel, is_additional_payment, additional_payment_reason,
    external_reference, idempotency_key, status,
    entered_by, approved_by, notes
  )
  VALUES (
    v_loan.customer_id, p_loan_id, v_schedule.id, p_payment_date, p_amount,
    p_payment_mode, p_payment_channel, p_is_additional_payment, p_additional_reason,
    p_external_reference, v_idem_key, 'COMMITTED',
    p_entered_by, p_approved_by, p_notes
  )
  RETURNING * INTO v_txn;

  SELECT remaining_contractual_repayment INTO v_rem
  FROM public.recalculate_loan_balances(p_loan_id);

  IF v_rem = 0 AND v_loan.status = 'ACTIVE' THEN
    UPDATE public.loans
    SET status = 'COMPLETED',
        closed_date = p_payment_date,
        updated_by = COALESCE(p_entered_by, p_approved_by),
        updated_at = NOW()
    WHERE id = p_loan_id;

    INSERT INTO public.audit_logs (
      entity_type, entity_id, action, new_value, reason,
      customer_id, loan_id, actor_profile_id
    )
    VALUES (
      'LOAN', p_loan_id, 'LOAN_AUTO_COMPLETED',
      jsonb_build_object('status', 'COMPLETED', 'closed_date', p_payment_date),
      'Total contractual repayment fully received',
      v_loan.customer_id, p_loan_id, COALESCE(p_entered_by, p_approved_by)
    );
  END IF;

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

-- Atomic payment reversal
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

-- Upsert daily collection entry (supports manual edit, auto-fill commit, and marking 0 = Not Received with full audit trail)
CREATE OR REPLACE FUNCTION public.upsert_daily_collection_entry(
  p_loan_id UUID,
  p_collection_date DATE,
  p_amount NUMERIC(14,2),
  p_payment_mode TEXT DEFAULT 'CASH',
  p_is_auto BOOLEAN DEFAULT false,
  p_notes TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS public.collection_schedules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loan public.loans%ROWTYPE;
  v_sched public.collection_schedules%ROWTYPE;
  v_max_day INTEGER;
  v_existing_sum NUMERIC(14,2);
  v_txn RECORD;
  v_new_txn public.payment_transactions%ROWTYPE;
  v_rem NUMERIC(14,2);
  v_action TEXT;
BEGIN
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Collection amount cannot be negative';
  END IF;

  SELECT * INTO v_loan FROM public.loans WHERE id = p_loan_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOAN_NOT_FOUND: Loan not found';
  END IF;

  IF p_collection_date < v_loan.start_date THEN
    RAISE EXCEPTION 'PAYMENT_DATE_OUT_OF_RANGE: Collection date % is before loan start date %',
      p_collection_date, v_loan.start_date;
  END IF;

  SELECT * INTO v_sched
  FROM public.collection_schedules
  WHERE loan_id = p_loan_id AND scheduled_date = p_collection_date
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT COALESCE(MAX(day_number), 0) INTO v_max_day FROM public.collection_schedules WHERE loan_id = p_loan_id;
    INSERT INTO public.collection_schedules (
      loan_id, customer_id, day_number, scheduled_date,
      expected_amount, actual_received_amount, running_contractual_balance,
      status, is_auto_filled, created_by, updated_by
    )
    VALUES (
      p_loan_id, v_loan.customer_id, v_max_day + 1, p_collection_date,
      v_loan.daily_installment, 0, v_loan.remaining_contractual_repayment,
      'PENDING', p_is_auto, p_actor_id, p_actor_id
    )
    RETURNING * INTO v_sched;
  END IF;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_existing_sum
  FROM public.payment_transactions
  WHERE loan_id = p_loan_id
    AND payment_date = p_collection_date
    AND status = 'COMMITTED';

  IF p_amount = 0 THEN
    -- Reverse any existing committed payments for this date
    FOR v_txn IN
      SELECT id FROM public.payment_transactions
      WHERE loan_id = p_loan_id
        AND payment_date = p_collection_date
        AND status = 'COMMITTED'
    LOOP
      PERFORM public.reverse_payment_transaction(
        v_txn.id,
        COALESCE(NULLIF(TRIM(p_notes), ''), 'Marked Not Received (₹0)'),
        p_actor_id
      );
    END LOOP;

    UPDATE public.collection_schedules
    SET status = 'MISSED',
        is_auto_filled = false,
        marked_missed_by = p_actor_id,
        marked_missed_at = NOW(),
        notes = COALESCE(NULLIF(TRIM(p_notes), ''), 'Not Received'),
        updated_by = p_actor_id,
        updated_at = NOW()
    WHERE id = v_sched.id;

    -- Reopen loan if it was auto-completed by the reversed payment
    IF v_loan.status = 'COMPLETED' AND NOT EXISTS (
      SELECT 1 FROM public.loans WHERE customer_id = v_loan.customer_id AND status = 'ACTIVE' AND id <> v_loan.id
    ) THEN
      UPDATE public.loans SET status = 'ACTIVE', closed_date = NULL, updated_by = p_actor_id WHERE id = p_loan_id;
    END IF;

    PERFORM public.recalculate_loan_balances(p_loan_id);

    INSERT INTO public.audit_logs (
      entity_type, entity_id, action, field_name, original_value, new_value, reason,
      customer_id, loan_id, actor_profile_id
    )
    VALUES (
      'COLLECTION_SCHEDULE', v_sched.id, 'MARKED_NOT_RECEIVED', 'actual_received_amount',
      jsonb_build_object('amount', v_existing_sum, 'date', p_collection_date),
      jsonb_build_object('amount', 0, 'status', 'MISSED', 'date', p_collection_date),
      COALESCE(NULLIF(TRIM(p_notes), ''), 'Marked Not Received (₹0)'),
      v_loan.customer_id, p_loan_id, p_actor_id
    );
  ELSE
    IF v_existing_sum <> p_amount THEN
      -- Reverse previous committed payments on this date before recording updated amount
      FOR v_txn IN
        SELECT id FROM public.payment_transactions
        WHERE loan_id = p_loan_id
          AND payment_date = p_collection_date
          AND status = 'COMMITTED'
      LOOP
        PERFORM public.reverse_payment_transaction(
          v_txn.id,
          COALESCE(NULLIF(TRIM(p_notes), ''), 'Daily collection amount edited'),
          p_actor_id
        );
      END LOOP;

      -- Ensure loan is ACTIVE when posting edited payment on a completed loan
      IF v_loan.status = 'COMPLETED' AND NOT EXISTS (
        SELECT 1 FROM public.loans WHERE customer_id = v_loan.customer_id AND status = 'ACTIVE' AND id <> v_loan.id
      ) THEN
        UPDATE public.loans SET status = 'ACTIVE', closed_date = NULL WHERE id = p_loan_id;
      END IF;

      INSERT INTO public.payment_transactions (
        customer_id, loan_id, schedule_id, payment_date, amount,
        payment_mode, payment_channel, idempotency_key, status,
        entered_by, approved_by, notes
      )
      VALUES (
        v_loan.customer_id, p_loan_id, v_sched.id, p_collection_date, p_amount,
        COALESCE(p_payment_mode, 'CASH'),
        CASE WHEN p_is_auto THEN 'AUTO_DAILY' ELSE 'WEB' END,
        'DAILY-' || p_loan_id::TEXT || '-' || p_collection_date::TEXT || '-' || gen_random_uuid()::TEXT,
        'COMMITTED', p_actor_id, p_actor_id,
        COALESCE(NULLIF(TRIM(p_notes), ''), CASE WHEN p_is_auto THEN 'Auto-filled daily collection' ELSE 'Manual daily collection' END)
      )
      RETURNING * INTO v_new_txn;

      UPDATE public.collection_schedules
      SET status = 'PENDING',
          is_auto_filled = p_is_auto,
          marked_missed_by = NULL,
          marked_missed_at = NULL,
          notes = COALESCE(NULLIF(TRIM(p_notes), ''), notes),
          updated_by = p_actor_id,
          updated_at = NOW()
      WHERE id = v_sched.id;

      SELECT remaining_contractual_repayment INTO v_rem
      FROM public.recalculate_loan_balances(p_loan_id);

      v_action := CASE
        WHEN v_existing_sum > 0 THEN 'DAILY_COLLECTION_EDITED'
        WHEN p_is_auto THEN 'DAILY_COLLECTION_AUTO_FILLED'
        ELSE 'DAILY_COLLECTION_RECORDED'
      END;

      INSERT INTO public.audit_logs (
        entity_type, entity_id, action, field_name, original_value, new_value, reason,
        customer_id, loan_id, actor_profile_id
      )
      VALUES (
        'COLLECTION_SCHEDULE', v_sched.id, v_action, 'actual_received_amount',
        jsonb_build_object('amount', v_existing_sum, 'date', p_collection_date),
        jsonb_build_object('amount', p_amount, 'date', p_collection_date, 'txn_code', v_new_txn.txn_code),
        COALESCE(NULLIF(TRIM(p_notes), ''), CASE WHEN p_is_auto THEN 'Auto-filled daily collection approved' ELSE 'Manual daily entry saved' END),
        v_loan.customer_id, p_loan_id, p_actor_id
      );

      IF v_rem = 0 THEN
        UPDATE public.loans
        SET status = 'COMPLETED', closed_date = p_collection_date, updated_by = p_actor_id, updated_at = NOW()
        WHERE id = p_loan_id AND status = 'ACTIVE';

        INSERT INTO public.audit_logs (
          entity_type, entity_id, action, new_value, reason,
          customer_id, loan_id, actor_profile_id
        )
        VALUES (
          'LOAN', p_loan_id, 'LOAN_AUTO_COMPLETED',
          jsonb_build_object('status', 'COMPLETED', 'closed_date', p_collection_date),
          'Loan fully recovered via daily collections',
          v_loan.customer_id, p_loan_id, p_actor_id
        );
      END IF;
    ELSE
      -- Amount unchanged (already committed)
      PERFORM public.recalculate_loan_balances(p_loan_id);
    END IF;
  END IF;

  SELECT * INTO v_sched FROM public.collection_schedules WHERE id = v_sched.id;
  RETURN v_sched;
END;
$$;

-- Approve all entries for a specific business date
CREATE OR REPLACE FUNCTION public.approve_daily_collection(
  p_collection_date DATE,
  p_entries JSONB,
  p_actor_id UUID,
  p_notes TEXT DEFAULT NULL
)
RETURNS public.daily_collection_approvals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor public.profiles%ROWTYPE;
  v_entry JSONB;
  v_total_expected NUMERIC(14,2) := 0;
  v_total_collected NUMERIC(14,2) := 0;
  v_total_count INTEGER := 0;
  v_received_count INTEGER := 0;
  v_not_received_count INTEGER := 0;
  v_approval public.daily_collection_approvals%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM public.profiles WHERE id = p_actor_id;
  IF NOT FOUND OR v_actor.role <> 'ADMIN' OR NOT v_actor.is_active THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only active ADMIN can approve daily collections';
  END IF;

  IF p_entries IS NOT NULL AND jsonb_typeof(p_entries) = 'array' THEN
    FOR v_entry IN SELECT * FROM jsonb_array_elements(p_entries)
    LOOP
      PERFORM public.upsert_daily_collection_entry(
        p_loan_id := (v_entry->>'loan_id')::UUID,
        p_collection_date := p_collection_date,
        p_amount := COALESCE((v_entry->>'amount')::NUMERIC, 0),
        p_payment_mode := COALESCE(v_entry->>'payment_mode', 'CASH'),
        p_is_auto := COALESCE((v_entry->>'is_auto')::BOOLEAN, false),
        p_notes := v_entry->>'notes',
        p_actor_id := p_actor_id
      );
    END LOOP;
  END IF;

  SELECT
    COALESCE(SUM(CASE WHEN status <> 'CANCELLED' THEN expected_amount ELSE 0 END), 0),
    COALESCE(SUM(actual_received_amount), 0),
    COUNT(*) FILTER (WHERE status <> 'CANCELLED'),
    COUNT(*) FILTER (WHERE actual_received_amount > 0),
    COUNT(*) FILTER (WHERE status = 'MISSED' OR (actual_received_amount = 0 AND status <> 'CANCELLED'))
  INTO v_total_expected, v_total_collected, v_total_count, v_received_count, v_not_received_count
  FROM public.collection_schedules
  WHERE scheduled_date = p_collection_date;

  INSERT INTO public.daily_collection_approvals (
    collection_date, status, total_expected, total_collected,
    total_loans_count, received_count, not_received_count,
    approved_by, approved_at, notes
  )
  VALUES (
    p_collection_date, 'APPROVED', v_total_expected, v_total_collected,
    v_total_count, v_received_count, v_not_received_count,
    p_actor_id, NOW(), p_notes
  )
  ON CONFLICT (collection_date) DO UPDATE SET
    status = 'APPROVED',
    total_expected = EXCLUDED.total_expected,
    total_collected = EXCLUDED.total_collected,
    total_loans_count = EXCLUDED.total_loans_count,
    received_count = EXCLUDED.received_count,
    not_received_count = EXCLUDED.not_received_count,
    approved_by = EXCLUDED.approved_by,
    approved_at = EXCLUDED.approved_at,
    notes = EXCLUDED.notes,
    updated_at = NOW()
  RETURNING * INTO v_approval;

  INSERT INTO public.audit_logs (
    entity_type, entity_id, action, new_value, reason, actor_profile_id, actor_role
  )
  VALUES (
    'DAILY_COLLECTION_APPROVAL', v_approval.id, 'DAILY_COLLECTION_APPROVED',
    to_jsonb(v_approval),
    COALESCE(NULLIF(TRIM(p_notes), ''), 'Admin approved daily collection for ' || p_collection_date::TEXT),
    p_actor_id, v_actor.role
  );

  RETURN v_approval;
END;
$$;

-- Close / Preclose loan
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

-- Renew loan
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

-- ----------------------------------------------------------------------------
-- STEP 5: ROW LEVEL SECURITY (ADMIN-ONLY WRITES, READ-ONLY FOR NON-ADMINS)
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loan_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_collection_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_reversals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loan_closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loan_renewals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- profiles
CREATE POLICY "Users view own profile or admin views all" ON public.profiles
  FOR SELECT USING (id = auth.uid() OR public.is_admin());
CREATE POLICY "Admin updates profiles" ON public.profiles
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY "Admin inserts profiles" ON public.profiles
  FOR INSERT WITH CHECK (public.is_admin() OR id = auth.uid());

-- customers
CREATE POLICY "Active users view customers" ON public.customers
  FOR SELECT USING (public.is_active_user());
CREATE POLICY "Admin inserts customers" ON public.customers
  FOR INSERT WITH CHECK (public.is_admin());
CREATE POLICY "Admin updates customers" ON public.customers
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

-- loan_plans
CREATE POLICY "Active users view loan plans" ON public.loan_plans
  FOR SELECT USING (public.is_active_user());
CREATE POLICY "Admin manages loan plans" ON public.loan_plans
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- loans
CREATE POLICY "Active users view loans" ON public.loans
  FOR SELECT USING (public.is_active_user());
CREATE POLICY "Admin inserts loans" ON public.loans
  FOR INSERT WITH CHECK (public.is_admin());
CREATE POLICY "Admin updates loans" ON public.loans
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

-- collection_schedules
CREATE POLICY "Active users view schedules" ON public.collection_schedules
  FOR SELECT USING (public.is_active_user());
CREATE POLICY "Admin inserts schedules" ON public.collection_schedules
  FOR INSERT WITH CHECK (public.is_admin());
CREATE POLICY "Admin updates schedules" ON public.collection_schedules
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

-- daily_collection_approvals
CREATE POLICY "Active users view daily approvals" ON public.daily_collection_approvals
  FOR SELECT USING (public.is_active_user());
CREATE POLICY "Admin manages daily approvals" ON public.daily_collection_approvals
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- payment_transactions
CREATE POLICY "Active users view payment transactions" ON public.payment_transactions
  FOR SELECT USING (public.is_active_user());
CREATE POLICY "Admin inserts payment transactions" ON public.payment_transactions
  FOR INSERT WITH CHECK (public.is_admin());
CREATE POLICY "Admin reverses payment transaction status" ON public.payment_transactions
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

-- payment_reversals
CREATE POLICY "Admin views reversals" ON public.payment_reversals
  FOR SELECT USING (public.is_admin());
CREATE POLICY "Admin inserts reversals" ON public.payment_reversals
  FOR INSERT WITH CHECK (public.is_admin());

-- loan_closures
CREATE POLICY "Active users view closures" ON public.loan_closures
  FOR SELECT USING (public.is_active_user());
CREATE POLICY "Admin inserts closures" ON public.loan_closures
  FOR INSERT WITH CHECK (public.is_admin());

-- loan_renewals
CREATE POLICY "Active users view renewals" ON public.loan_renewals
  FOR SELECT USING (public.is_active_user());
CREATE POLICY "Admin inserts renewals" ON public.loan_renewals
  FOR INSERT WITH CHECK (public.is_admin());

-- financial_adjustments
CREATE POLICY "Admin views adjustments" ON public.financial_adjustments
  FOR SELECT USING (public.is_admin());
CREATE POLICY "Admin manages adjustments" ON public.financial_adjustments
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- audit_logs
CREATE POLICY "Admin views audit logs" ON public.audit_logs
  FOR SELECT USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- STEP 6: TRIGGERS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_customers_updated_at BEFORE UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_loan_plans_updated_at BEFORE UPDATE ON public.loan_plans FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_loans_updated_at BEFORE UPDATE ON public.loans FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_schedules_updated_at BEFORE UPDATE ON public.collection_schedules FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_daily_approvals_updated_at BEFORE UPDATE ON public.daily_collection_approvals FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_assign_loan_plan_uid
  BEFORE INSERT ON public.loan_plans
  FOR EACH ROW EXECUTE FUNCTION public.assign_loan_plan_uid();

CREATE OR REPLACE FUNCTION public.prevent_self_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF NEW.id = auth.uid() THEN
      RAISE EXCEPTION 'FORBIDDEN: Users cannot change their own role';
    END IF;
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'FORBIDDEN: Only ADMIN can change user roles';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_prevent_self_role_change
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_self_role_change();

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, username, full_name, email, role, is_active)
  VALUES (
    NEW.id,
    LOWER(COALESCE(NEW.raw_user_meta_data->>'username', split_part(NEW.email, '@', 1))),
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    NEW.email,
    'GUEST',
    true
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

CREATE OR REPLACE FUNCTION public.protect_payment_transaction_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'IMMUTABLE_LEDGER: Deleting payment transactions is forbidden. Use payment_reversals.';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.loan_id IS DISTINCT FROM OLD.loan_id
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.payment_date IS DISTINCT FROM OLD.payment_date
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.txn_code IS DISTINCT FROM OLD.txn_code THEN
      RAISE EXCEPTION 'IMMUTABLE_LEDGER: Core financial fields on payment_transactions cannot be modified. Create a reversal instead.';
    END IF;
    IF OLD.status = 'REVERSED' AND NEW.status <> 'REVERSED' THEN
      RAISE EXCEPTION 'IMMUTABLE_LEDGER: A reversed transaction cannot be un-reversed.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_protect_payment_transactions
  BEFORE UPDATE OR DELETE ON public.payment_transactions
  FOR EACH ROW EXECUTE FUNCTION public.protect_payment_transaction_immutability();

CREATE OR REPLACE FUNCTION public.protect_customer_deletion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.loans WHERE customer_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.payment_transactions WHERE customer_id = OLD.id) THEN
    RAISE EXCEPTION 'CUSTOMER_HAS_HISTORY: Customers with financial history cannot be deleted. Archive the customer instead.';
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER trg_protect_customer_deletion
  BEFORE DELETE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.protect_customer_deletion();

CREATE OR REPLACE FUNCTION public.forbid_update_or_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_RECORD: % records cannot be updated or deleted', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER trg_immutable_audit_logs BEFORE UPDATE OR DELETE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.forbid_update_or_delete();
CREATE TRIGGER trg_immutable_payment_reversals BEFORE UPDATE OR DELETE ON public.payment_reversals FOR EACH ROW EXECUTE FUNCTION public.forbid_update_or_delete();
CREATE TRIGGER trg_immutable_loan_closures BEFORE UPDATE OR DELETE ON public.loan_closures FOR EACH ROW EXECUTE FUNCTION public.forbid_update_or_delete();
CREATE TRIGGER trg_immutable_loan_renewals BEFORE UPDATE OR DELETE ON public.loan_renewals FOR EACH ROW EXECUTE FUNCTION public.forbid_update_or_delete();

-- ----------------------------------------------------------------------------
-- STEP 7: SEED ADMIN USERS (pdek / pdek  &  dmkadam / dmkadam)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_pdek_id UUID := gen_random_uuid();
  v_dmkadam_id UUID := gen_random_uuid();
  v_pdek_hash TEXT := crypt('pdek', gen_salt('bf'));
  v_dmkadam_hash TEXT := crypt('dmkadam', gen_salt('bf'));
BEGIN
  -- 1. pdek (password: pdek)
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change
  )
  VALUES (
    '00000000-0000-0000-0000-000000000000',
    v_pdek_id,
    'authenticated',
    'authenticated',
    'pdek@microfinance.local',
    v_pdek_hash,
    NOW(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"username":"pdek","full_name":"pdek"}'::jsonb,
    NOW(), NOW(), '', '', '', ''
  );

  INSERT INTO auth.identities (
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  )
  VALUES (
    gen_random_uuid(),
    v_pdek_id,
    v_pdek_id::TEXT,
    jsonb_build_object('sub', v_pdek_id::TEXT, 'email', 'pdek@microfinance.local'),
    'email',
    NOW(), NOW(), NOW()
  );

  INSERT INTO public.profiles (id, username, full_name, email, role, password_hash, is_active)
  VALUES (v_pdek_id, 'pdek', 'pdek', 'pdek@microfinance.local', 'ADMIN', v_pdek_hash, true)
  ON CONFLICT (id) DO UPDATE SET
    username = 'pdek',
    full_name = 'pdek',
    role = 'ADMIN',
    password_hash = v_pdek_hash,
    is_active = true;

  -- 2. dmkadam (password: dmkadam)
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change
  )
  VALUES (
    '00000000-0000-0000-0000-000000000000',
    v_dmkadam_id,
    'authenticated',
    'authenticated',
    'dmkadam@microfinance.local',
    v_dmkadam_hash,
    NOW(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"username":"dmkadam","full_name":"dmkadam"}'::jsonb,
    NOW(), NOW(), '', '', '', ''
  );

  INSERT INTO auth.identities (
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  )
  VALUES (
    gen_random_uuid(),
    v_dmkadam_id,
    v_dmkadam_id::TEXT,
    jsonb_build_object('sub', v_dmkadam_id::TEXT, 'email', 'dmkadam@microfinance.local'),
    'email',
    NOW(), NOW(), NOW()
  );

  INSERT INTO public.profiles (id, username, full_name, email, role, password_hash, is_active)
  VALUES (v_dmkadam_id, 'dmkadam', 'dmkadam', 'dmkadam@microfinance.local', 'ADMIN', v_dmkadam_hash, true)
  ON CONFLICT (id) DO UPDATE SET
    username = 'dmkadam',
    full_name = 'dmkadam',
    role = 'ADMIN',
    password_hash = v_dmkadam_hash,
    is_active = true;
END $$;

-- ----------------------------------------------------------------------------
-- STEP 8: SCHEMA GRANTS FOR SUPABASE ROLES (service_role, authenticated, anon)
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
