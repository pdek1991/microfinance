-- ============================================================================
-- setup.sql - Master Ordered Setup Script for Supabase SQL Editor
-- Execute this entire script once on a fresh Supabase database.
-- ============================================================================

-- ============================================================================
-- 001_initial_schema.sql
-- Microfinance Loan & Daily Collection Management System
-- Normalized PostgreSQL Schema for Supabase
-- Timezone: Asia/Kolkata | Currency: INR (NUMERIC(14,2))
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Human-readable code sequences
CREATE SEQUENCE IF NOT EXISTS seq_customer_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_loan_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_txn_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_reversal_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_closure_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_adjustment_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_batch_code START WITH 1 INCREMENT BY 1;

-- 1. profiles (linked 1:1 to auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'GUEST' CHECK (role IN ('ADMIN', 'STAFF', 'GUEST')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. customers (never auto-merged; identical names & duplicate mobiles permitted; archive instead of delete)
CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_code TEXT UNIQUE NOT NULL DEFAULT ('CUST-' || LPAD(nextval('seq_customer_code')::TEXT, 4, '0')),
  full_name TEXT NOT NULL,
  mobile_number TEXT NOT NULL,
  address TEXT NOT NULL,
  registration_date DATE NOT NULL DEFAULT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE,
  reference_id TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  created_by UUID REFERENCES public.profiles(id),
  updated_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. loan_plans (configurable plans; snapshots copied onto loans at origination)
CREATE TABLE IF NOT EXISTS public.loan_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  name_mr TEXT NOT NULL,
  principal_amount NUMERIC(14,2) NOT NULL CHECK (principal_amount > 0),
  daily_installment NUMERIC(14,2) NOT NULL CHECK (daily_installment > 0),
  duration_days INTEGER NOT NULL CHECK (duration_days > 0),
  total_contractual_repayment NUMERIC(14,2) GENERATED ALWAYS AS (daily_installment * duration_days) STORED,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id),
  updated_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. loans (stores plan snapshot + exact contractual repayment figures)
CREATE TABLE IF NOT EXISTS public.loans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_code TEXT UNIQUE NOT NULL DEFAULT ('LN-' || LPAD(nextval('seq_loan_code')::TEXT, 4, '0')),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  plan_id UUID NOT NULL REFERENCES public.loan_plans(id) ON DELETE RESTRICT,
  plan_name_snapshot TEXT NOT NULL,
  principal_amount NUMERIC(14,2) NOT NULL CHECK (principal_amount > 0),
  daily_installment NUMERIC(14,2) NOT NULL CHECK (daily_installment > 0),
  duration_days INTEGER NOT NULL CHECK (duration_days > 0),
  total_contractual_repayment NUMERIC(14,2) NOT NULL CHECK (total_contractual_repayment = daily_installment * duration_days),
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

-- 5. collection_schedules (idempotent daily schedule rows; expected is never actual)
CREATE TABLE IF NOT EXISTS public.collection_schedules (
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

-- 6. collection_batches (Telegram & Web batch lifecycle)
CREATE TABLE IF NOT EXISTS public.collection_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_code TEXT UNIQUE NOT NULL DEFAULT ('BATCH-' || LPAD(nextval('seq_batch_code')::TEXT, 4, '0')),
  source TEXT NOT NULL DEFAULT 'TELEGRAM' CHECK (source IN ('TELEGRAM', 'WEB')),
  telegram_group_id BIGINT,
  submitted_by_telegram_user_id BIGINT,
  submitted_by_profile_id UUID REFERENCES public.profiles(id),
  confirmed_by_profile_id UUID REFERENCES public.profiles(id),
  batch_business_date DATE,
  raw_message_text TEXT,
  status TEXT NOT NULL DEFAULT 'RECEIVED' CHECK (
    status IN (
      'RECEIVED',
      'PARSING',
      'VALIDATING',
      'PREVIEW_READY',
      'AWAITING_CONFIRMATION',
      'PROCESSING',
      'PARTIALLY_PROCESSED',
      'COMPLETED',
      'REJECTED',
      'CANCELLED'
    )
  ),
  total_lines INTEGER NOT NULL DEFAULT 0,
  valid_lines INTEGER NOT NULL DEFAULT 0,
  needs_review_lines INTEGER NOT NULL DEFAULT 0,
  processed_lines INTEGER NOT NULL DEFAULT 0,
  failed_lines INTEGER NOT NULL DEFAULT 0,
  reconciliation_summary JSONB,
  finished_at TIMESTAMPTZ,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. payment_transactions (immutable financial ledger; corrections via reversals only)
CREATE TABLE IF NOT EXISTS public.payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  txn_code TEXT UNIQUE NOT NULL DEFAULT ('TXN-' || LPAD(nextval('seq_txn_code')::TEXT, 5, '0')),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  loan_id UUID NOT NULL REFERENCES public.loans(id) ON DELETE RESTRICT,
  schedule_id UUID REFERENCES public.collection_schedules(id) ON DELETE RESTRICT,
  payment_date DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_mode TEXT NOT NULL DEFAULT 'CASH' CHECK (payment_mode IN ('CASH', 'UPI', 'BANK_TRANSFER', 'OTHER')),
  payment_channel TEXT NOT NULL DEFAULT 'WEB' CHECK (payment_channel IN ('WEB', 'TELEGRAM', 'CLOSURE', 'HISTORICAL_CORRECTION')),
  is_additional_payment BOOLEAN NOT NULL DEFAULT false,
  additional_payment_reason TEXT,
  external_reference TEXT,
  telegram_group_id BIGINT,
  telegram_user_id BIGINT,
  telegram_message_id BIGINT,
  telegram_update_id BIGINT,
  batch_id UUID REFERENCES public.collection_batches(id) ON DELETE RESTRICT,
  idempotency_key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMMITTED' CHECK (status IN ('COMMITTED', 'REVERSED')),
  entered_by UUID REFERENCES public.profiles(id),
  approved_by UUID REFERENCES public.profiles(id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. collection_batch_entries
CREATE TABLE IF NOT EXISTS public.collection_batch_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.collection_batches(id) ON DELETE CASCADE,
  line_number INTEGER NOT NULL,
  raw_line TEXT NOT NULL,
  parsed_customer_query TEXT,
  parsed_customer_code TEXT,
  parsed_loan_code TEXT,
  parsed_amount NUMERIC(14,2),
  parsed_date DATE,
  resolved_customer_id UUID REFERENCES public.customers(id),
  resolved_loan_id UUID REFERENCES public.loans(id),
  entry_status TEXT NOT NULL DEFAULT 'NEEDS_REVIEW' CHECK (
    entry_status IN ('VALID', 'NEEDS_REVIEW', 'DUPLICATE', 'INVALID', 'PROCESSED', 'FAILED', 'CANCELLED')
  ),
  error_code TEXT,
  error_message_mr TEXT,
  error_message_en TEXT,
  corrective_action_mr TEXT,
  is_additional_approved BOOLEAN NOT NULL DEFAULT false,
  additional_reason TEXT,
  payment_transaction_id UUID REFERENCES public.payment_transactions(id),
  telegram_message_id BIGINT,
  telegram_update_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. payment_reversals
CREATE TABLE IF NOT EXISTS public.payment_reversals (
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

-- 10. loan_closures
CREATE TABLE IF NOT EXISTS public.loan_closures (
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

-- 11. loan_renewals
CREATE TABLE IF NOT EXISTS public.loan_renewals (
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

-- 12. financial_adjustments
CREATE TABLE IF NOT EXISTS public.financial_adjustments (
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

-- 13. telegram_authorized_groups
CREATE TABLE IF NOT EXISTS public.telegram_authorized_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_group_id BIGINT UNIQUE NOT NULL,
  group_title TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  require_finish_confirm BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. telegram_authorized_users
CREATE TABLE IF NOT EXISTS public.telegram_authorized_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_user_id BIGINT UNIQUE NOT NULL,
  telegram_username TEXT,
  full_name TEXT NOT NULL,
  profile_id UUID REFERENCES public.profiles(id),
  telegram_role TEXT NOT NULL DEFAULT 'TELEGRAM_VIEWER' CHECK (
    telegram_role IN ('TELEGRAM_ADMIN', 'TELEGRAM_COLLECTOR', 'TELEGRAM_VIEWER')
  ),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. telegram_processed_messages (webhook idempotency & security log)
CREATE TABLE IF NOT EXISTS public.telegram_processed_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_update_id BIGINT UNIQUE NOT NULL,
  telegram_group_id BIGINT,
  telegram_user_id BIGINT,
  telegram_message_id BIGINT,
  command_name TEXT,
  processing_status TEXT NOT NULL CHECK (
    processing_status IN ('RECEIVED', 'PROCESSED', 'REJECTED', 'DUPLICATE_IGNORED')
  ),
  rejection_reason TEXT,
  raw_payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. telegram_notification_logs
CREATE TABLE IF NOT EXISTS public.telegram_notification_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID REFERENCES public.collection_batches(id),
  payment_transaction_id UUID REFERENCES public.payment_transactions(id),
  telegram_group_id BIGINT NOT NULL,
  notification_type TEXT NOT NULL CHECK (
    notification_type IN (
      'PAYMENT_SUCCESS',
      'PAYMENT_PARTIAL',
      'PAYMENT_REJECTED',
      'DUPLICATE_ALERT',
      'BATCH_PREVIEW',
      'BATCH_SUMMARY',
      'CLOSURE_NOTICE',
      'SYSTEM_ALERT'
    )
  ),
  message_text TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (delivery_status IN ('PENDING', 'SENT', 'FAILED')),
  telegram_response JSONB,
  error_message TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. audit_logs (immutable)
CREATE TABLE IF NOT EXISTS public.audit_logs (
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

-- 18. application_settings
CREATE TABLE IF NOT EXISTS public.application_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key TEXT UNIQUE NOT NULL,
  setting_value JSONB NOT NULL,
  description TEXT,
  updated_by UUID REFERENCES public.profiles(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ============================================================================
-- 002_indexes.sql
-- Performance & Financial Integrity Indexes
-- ============================================================================

-- CRITICAL BUSINESS RULE: At most ONE ACTIVE loan per customer enforced in DB
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_loan_per_customer
  ON public.loans (customer_id)
  WHERE status = 'ACTIVE';

-- Customers search indexes
CREATE INDEX IF NOT EXISTS idx_customers_code ON public.customers (customer_code);
CREATE INDEX IF NOT EXISTS idx_customers_name ON public.customers (LOWER(full_name));
CREATE INDEX IF NOT EXISTS idx_customers_mobile ON public.customers (mobile_number);
CREATE INDEX IF NOT EXISTS idx_customers_status ON public.customers (status);

-- Loans indexes
CREATE INDEX IF NOT EXISTS idx_loans_customer_id ON public.loans (customer_id);
CREATE INDEX IF NOT EXISTS idx_loans_status ON public.loans (status);
CREATE INDEX IF NOT EXISTS idx_loans_code ON public.loans (loan_code);
CREATE INDEX IF NOT EXISTS idx_loans_start_date ON public.loans (start_date);

-- Collection schedules indexes
CREATE INDEX IF NOT EXISTS idx_schedules_loan_id ON public.collection_schedules (loan_id);
CREATE INDEX IF NOT EXISTS idx_schedules_customer_id ON public.collection_schedules (customer_id);
CREATE INDEX IF NOT EXISTS idx_schedules_scheduled_date ON public.collection_schedules (scheduled_date);
CREATE INDEX IF NOT EXISTS idx_schedules_status ON public.collection_schedules (status);
CREATE INDEX IF NOT EXISTS idx_schedules_date_status ON public.collection_schedules (scheduled_date, status);

-- Payment transactions indexes
CREATE INDEX IF NOT EXISTS idx_payments_loan_date ON public.payment_transactions (loan_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_payments_customer_date ON public.payment_transactions (customer_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payment_transactions (status);
CREATE INDEX IF NOT EXISTS idx_payments_batch_id ON public.payment_transactions (batch_id);
CREATE INDEX IF NOT EXISTS idx_payments_telegram_msg ON public.payment_transactions (telegram_group_id, telegram_message_id);
CREATE INDEX IF NOT EXISTS idx_payments_created_at ON public.payment_transactions (created_at DESC);

-- Reversals, closures, adjustments, renewals
CREATE INDEX IF NOT EXISTS idx_reversals_loan_id ON public.payment_reversals (loan_id);
CREATE INDEX IF NOT EXISTS idx_closures_customer_id ON public.loan_closures (customer_id);
CREATE INDEX IF NOT EXISTS idx_adjustments_loan_id ON public.financial_adjustments (loan_id);
CREATE INDEX IF NOT EXISTS idx_renewals_customer_id ON public.loan_renewals (customer_id);

-- Telegram & batches
CREATE INDEX IF NOT EXISTS idx_batches_status ON public.collection_batches (status);
CREATE INDEX IF NOT EXISTS idx_batches_date ON public.collection_batches (batch_business_date);
CREATE INDEX IF NOT EXISTS idx_batch_entries_batch_id ON public.collection_batch_entries (batch_id);
CREATE INDEX IF NOT EXISTS idx_batch_entries_status ON public.collection_batch_entries (entry_status);
CREATE INDEX IF NOT EXISTS idx_tg_notif_batch_id ON public.telegram_notification_logs (batch_id);
CREATE INDEX IF NOT EXISTS idx_tg_notif_status ON public.telegram_notification_logs (delivery_status);

-- Audit logs
CREATE INDEX IF NOT EXISTS idx_audit_entity ON public.audit_logs (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_loan_id ON public.audit_logs (loan_id);
CREATE INDEX IF NOT EXISTS idx_audit_customer_id ON public.audit_logs (customer_id);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON public.audit_logs (created_at DESC);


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


-- ============================================================================
-- 004_rls_policies.sql
-- Row Level Security Policies (ADMIN, STAFF, GUEST)
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loan_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_reversals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loan_closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loan_renewals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_batch_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_authorized_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_authorized_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_processed_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_notification_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_settings ENABLE ROW LEVEL SECURITY;

-- Helper: active authenticated user (any role)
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

-- 1. profiles
CREATE POLICY "Users view own profile or admin views all"
  ON public.profiles FOR SELECT
  USING (id = auth.uid() OR public.is_admin());

CREATE POLICY "Admin updates profiles"
  ON public.profiles FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "Admin inserts profiles"
  ON public.profiles FOR INSERT
  WITH CHECK (public.is_admin() OR id = auth.uid());

-- 2. customers
CREATE POLICY "Active users view customers"
  ON public.customers FOR SELECT
  USING (public.is_active_user());

CREATE POLICY "Staff and Admin insert customers"
  ON public.customers FOR INSERT
  WITH CHECK (public.is_staff_or_admin());

CREATE POLICY "Staff and Admin update customers"
  ON public.customers FOR UPDATE
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

-- 3. loan_plans
CREATE POLICY "Active users view loan plans"
  ON public.loan_plans FOR SELECT
  USING (public.is_active_user());

CREATE POLICY "Admin manages loan plans"
  ON public.loan_plans FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 4. loans
CREATE POLICY "Active users view loans"
  ON public.loans FOR SELECT
  USING (public.is_active_user());

CREATE POLICY "Staff and Admin insert loans via RPC"
  ON public.loans FOR INSERT
  WITH CHECK (public.is_staff_or_admin());

CREATE POLICY "Admin updates loans"
  ON public.loans FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 5. collection_schedules
CREATE POLICY "Active users view schedules"
  ON public.collection_schedules FOR SELECT
  USING (public.is_active_user());

CREATE POLICY "Staff and Admin insert/update schedules"
  ON public.collection_schedules FOR INSERT
  WITH CHECK (public.is_staff_or_admin());

CREATE POLICY "Staff and Admin update schedules"
  ON public.collection_schedules FOR UPDATE
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

-- 6. payment_transactions (no DELETE policy; immutable)
CREATE POLICY "Active users view payment transactions"
  ON public.payment_transactions FOR SELECT
  USING (public.is_active_user());

CREATE POLICY "Staff and Admin insert payment transactions"
  ON public.payment_transactions FOR INSERT
  WITH CHECK (public.is_staff_or_admin());

CREATE POLICY "Admin reverses payment transaction status"
  ON public.payment_transactions FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 7. payment_reversals
CREATE POLICY "Staff and Admin view reversals"
  ON public.payment_reversals FOR SELECT
  USING (public.is_staff_or_admin());

CREATE POLICY "Admin inserts reversals"
  ON public.payment_reversals FOR INSERT
  WITH CHECK (public.is_admin());

-- 8. loan_closures
CREATE POLICY "Active users view closures"
  ON public.loan_closures FOR SELECT
  USING (public.is_active_user());

CREATE POLICY "Admin inserts closures"
  ON public.loan_closures FOR INSERT
  WITH CHECK (public.is_admin());

-- 9. loan_renewals
CREATE POLICY "Active users view renewals"
  ON public.loan_renewals FOR SELECT
  USING (public.is_active_user());

CREATE POLICY "Admin inserts renewals"
  ON public.loan_renewals FOR INSERT
  WITH CHECK (public.is_admin());

-- 10. financial_adjustments
CREATE POLICY "Staff and Admin view adjustments"
  ON public.financial_adjustments FOR SELECT
  USING (public.is_staff_or_admin());

CREATE POLICY "Admin manages adjustments"
  ON public.financial_adjustments FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 11. collection_batches & entries
CREATE POLICY "Staff and Admin view batches"
  ON public.collection_batches FOR SELECT
  USING (public.is_staff_or_admin());

CREATE POLICY "Staff and Admin insert batches"
  ON public.collection_batches FOR INSERT
  WITH CHECK (public.is_staff_or_admin());

CREATE POLICY "Staff and Admin update batches"
  ON public.collection_batches FOR UPDATE
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

CREATE POLICY "Staff and Admin view batch entries"
  ON public.collection_batch_entries FOR SELECT
  USING (public.is_staff_or_admin());

CREATE POLICY "Staff and Admin insert/update batch entries"
  ON public.collection_batch_entries FOR ALL
  USING (public.is_staff_or_admin())
  WITH CHECK (public.is_staff_or_admin());

-- 12. Telegram security & logs
CREATE POLICY "Staff and Admin view telegram groups"
  ON public.telegram_authorized_groups FOR SELECT
  USING (public.is_staff_or_admin());

CREATE POLICY "Admin manages telegram groups"
  ON public.telegram_authorized_groups FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "Staff and Admin view telegram users"
  ON public.telegram_authorized_users FOR SELECT
  USING (public.is_staff_or_admin());

CREATE POLICY "Admin manages telegram users"
  ON public.telegram_authorized_users FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "Admin views processed telegram messages"
  ON public.telegram_processed_messages FOR SELECT
  USING (public.is_admin());

CREATE POLICY "Staff and Admin view notification logs"
  ON public.telegram_notification_logs FOR SELECT
  USING (public.is_staff_or_admin());

-- 13. audit_logs (read-only for ADMIN; never update/delete)
CREATE POLICY "Admin views audit logs"
  ON public.audit_logs FOR SELECT
  USING (public.is_admin());

-- 14. application_settings
CREATE POLICY "Active users view non-secret settings"
  ON public.application_settings FOR SELECT
  USING (public.is_active_user());

CREATE POLICY "Admin manages settings"
  ON public.application_settings FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());


-- ============================================================================
-- 005_triggers.sql
-- Immutability Guards, Updated-At Triggers, Role Escalation Prevention,
-- and Auth User Profile Auto-Creation
-- ============================================================================

-- 1. Standard updated_at trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_customers_updated_at ON public.customers;
CREATE TRIGGER trg_customers_updated_at BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_loan_plans_updated_at ON public.loan_plans;
CREATE TRIGGER trg_loan_plans_updated_at BEFORE UPDATE ON public.loan_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_loans_updated_at ON public.loans;
CREATE TRIGGER trg_loans_updated_at BEFORE UPDATE ON public.loans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_schedules_updated_at ON public.collection_schedules;
CREATE TRIGGER trg_schedules_updated_at BEFORE UPDATE ON public.collection_schedules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_batches_updated_at ON public.collection_batches;
CREATE TRIGGER trg_batches_updated_at BEFORE UPDATE ON public.collection_batches
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_batch_entries_updated_at ON public.collection_batch_entries;
CREATE TRIGGER trg_batch_entries_updated_at BEFORE UPDATE ON public.collection_batch_entries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_tg_groups_updated_at ON public.telegram_authorized_groups;
CREATE TRIGGER trg_tg_groups_updated_at BEFORE UPDATE ON public.telegram_authorized_groups
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_tg_users_updated_at ON public.telegram_authorized_users;
CREATE TRIGGER trg_tg_users_updated_at BEFORE UPDATE ON public.telegram_authorized_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. Prevent self-role escalation on profiles
CREATE OR REPLACE FUNCTION public.prevent_self_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Allow service_role or SQL Editor (auth.uid() IS NULL)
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

DROP TRIGGER IF EXISTS trg_prevent_self_role_change ON public.profiles;
CREATE TRIGGER trg_prevent_self_role_change
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_self_role_change();

-- 3. Auto-create profile when a new Supabase Auth user signs up
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_count INTEGER;
  v_bootstrap_email TEXT;
  v_assigned_role TEXT := 'GUEST';
BEGIN
  SELECT COUNT(*) INTO v_admin_count FROM public.profiles WHERE role = 'ADMIN' AND is_active = true;

  SELECT (setting_value->>'email')
  INTO v_bootstrap_email
  FROM public.application_settings
  WHERE setting_key = 'admin_bootstrap_email'
  LIMIT 1;

  -- First user in system or explicit bootstrap email becomes ADMIN if no active admin exists yet
  IF v_admin_count = 0 AND (
    v_bootstrap_email IS NULL OR LOWER(v_bootstrap_email) = LOWER(NEW.email)
  ) THEN
    v_assigned_role := 'ADMIN';
  END IF;

  INSERT INTO public.profiles (id, full_name, email, role, is_active)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    NEW.email,
    v_assigned_role,
    true
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- 4. Financial immutability triggers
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

DROP TRIGGER IF EXISTS trg_protect_payment_transactions ON public.payment_transactions;
CREATE TRIGGER trg_protect_payment_transactions
  BEFORE UPDATE OR DELETE ON public.payment_transactions
  FOR EACH ROW EXECUTE FUNCTION public.protect_payment_transaction_immutability();

-- 5. Protect customers with financial history from hard deletion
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

DROP TRIGGER IF EXISTS trg_protect_customer_deletion ON public.customers;
CREATE TRIGGER trg_protect_customer_deletion
  BEFORE DELETE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.protect_customer_deletion();

-- 6. Protect immutable audit logs, reversals, closures, renewals from update/delete
CREATE OR REPLACE FUNCTION public.forbid_update_or_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_RECORD: % records cannot be updated or deleted', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_audit_logs ON public.audit_logs;
CREATE TRIGGER trg_immutable_audit_logs
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.forbid_update_or_delete();

DROP TRIGGER IF EXISTS trg_immutable_payment_reversals ON public.payment_reversals;
CREATE TRIGGER trg_immutable_payment_reversals
  BEFORE UPDATE OR DELETE ON public.payment_reversals
  FOR EACH ROW EXECUTE FUNCTION public.forbid_update_or_delete();

DROP TRIGGER IF EXISTS trg_immutable_loan_closures ON public.loan_closures;
CREATE TRIGGER trg_immutable_loan_closures
  BEFORE UPDATE OR DELETE ON public.loan_closures
  FOR EACH ROW EXECUTE FUNCTION public.forbid_update_or_delete();

DROP TRIGGER IF EXISTS trg_immutable_loan_renewals ON public.loan_renewals;
CREATE TRIGGER trg_immutable_loan_renewals
  BEFORE UPDATE OR DELETE ON public.loan_renewals
  FOR EACH ROW EXECUTE FUNCTION public.forbid_update_or_delete();


-- ============================================================================
-- 006_seed_loan_plans.sql
-- Initial Standard Loan Plans & Default Application Settings
-- Safe & Idempotent (ON CONFLICT DO NOTHING)
-- ============================================================================

INSERT INTO public.loan_plans (
  plan_code, name, name_mr, principal_amount, daily_installment, duration_days, is_active
)
VALUES
  ('PLAN-40K-60D', 'â‚¹40,000 Plan (â‚¹1,000 Ã— 60 days)', 'â‚¹à¥ªà¥¦,à¥¦à¥¦à¥¦ à¤¯à¥‹à¤œà¤¨à¤¾ (â‚¹à¥§,à¥¦à¥¦à¥¦ Ã— à¥¬à¥¦ à¤¦à¤¿à¤µà¤¸)', 40000.00, 1000.00, 60, true),
  ('PLAN-30K-50D', 'â‚¹30,000 Plan (â‚¹900 Ã— 50 days)', 'â‚¹à¥©à¥¦,à¥¦à¥¦à¥¦ à¤¯à¥‹à¤œà¤¨à¤¾ (â‚¹à¥¯à¥¦à¥¦ Ã— à¥«à¥¦ à¤¦à¤¿à¤µà¤¸)', 30000.00, 900.00, 50, true),
  ('PLAN-20K-60D', 'â‚¹20,000 Plan (â‚¹500 Ã— 60 days)', 'â‚¹à¥¨à¥¦,à¥¦à¥¦à¥¦ à¤¯à¥‹à¤œà¤¨à¤¾ (â‚¹à¥«à¥¦à¥¦ Ã— à¥¬à¥¦ à¤¦à¤¿à¤µà¤¸)', 20000.00, 500.00, 60, true)
ON CONFLICT (plan_code) DO NOTHING;

INSERT INTO public.application_settings (setting_key, setting_value, description)
VALUES
  (
    'company_profile',
    '{"name_mr": "à¤®à¤¾à¤¯à¤•à¥à¤°à¥‹à¤«à¤¾à¤¯à¤¨à¤¾à¤¨à¥à¤¸ à¤¦à¥ˆà¤¨à¤¿à¤• à¤µà¤¸à¥à¤²à¥€ à¤¨à¥‹à¤‚à¤¦à¤µà¤¹à¥€", "name_en": "Microfinance Daily Collection Ledger", "tagline_mr": "à¤µà¤¿à¤¶à¥à¤µà¤¾à¤¸à¥‚ à¤†à¤°à¥à¤¥à¤¿à¤• à¤¨à¥‹à¤‚à¤¦ à¤µà¥à¤¯à¤µà¤¸à¥à¤¥à¤¾à¤ªà¤¨", "tagline_en": "Auditable Financial Record Management"}'::jsonb,
    'Organization branding for web header and A4 PDF reports'
  ),
  (
    'telegram_direct_single_pay',
    '{"enabled": false}'::jsonb,
    'When enabled by ADMIN, allows direct processing of a single unambiguous /pay command after all validations & idempotency checks'
  ),
  (
    'default_language',
    '{"lang": "mr"}'::jsonb,
    'Default UI language (mr = Marathi, en = English)'
  )
ON CONFLICT (setting_key) DO NOTHING;

