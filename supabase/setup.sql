-- ============================================================================
-- setup.sql - Master Setup Script for Supabase SQL Editor (Fresh Database)
-- For wiping an existing database and dropping old Telegram/Settings tables,
-- run supabase/reset_and_update_schema.sql instead.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SEQUENCE IF NOT EXISTS seq_customer_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_loan_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_loan_plan_uid START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_txn_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_reversal_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_closure_code START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS seq_adjustment_code START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS public.profiles (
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

CREATE TABLE IF NOT EXISTS public.customers (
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

CREATE TABLE IF NOT EXISTS public.loan_plans (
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

CREATE TABLE IF NOT EXISTS public.loans (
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

CREATE TABLE IF NOT EXISTS public.daily_collection_approvals (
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

CREATE TABLE IF NOT EXISTS public.payment_transactions (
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_unique_name ON public.customers (LOWER(TRIM(full_name)));
CREATE UNIQUE INDEX IF NOT EXISTS idx_loan_plans_unique_name ON public.loan_plans (LOWER(TRIM(name)));
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_loan_per_customer ON public.loans (customer_id) WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_customers_code ON public.customers (customer_code);
CREATE INDEX IF NOT EXISTS idx_customers_mobile ON public.customers (mobile_number);
CREATE INDEX IF NOT EXISTS idx_customers_status ON public.customers (status);
CREATE INDEX IF NOT EXISTS idx_loans_customer_id ON public.loans (customer_id);
CREATE INDEX IF NOT EXISTS idx_loans_status ON public.loans (status);
CREATE INDEX IF NOT EXISTS idx_loans_code ON public.loans (loan_code);
CREATE INDEX IF NOT EXISTS idx_loans_start_date ON public.loans (start_date);
CREATE INDEX IF NOT EXISTS idx_loans_term ON public.loans (customer_id, term_number);
CREATE INDEX IF NOT EXISTS idx_schedules_loan_id ON public.collection_schedules (loan_id);
CREATE INDEX IF NOT EXISTS idx_schedules_customer_id ON public.collection_schedules (customer_id);
CREATE INDEX IF NOT EXISTS idx_schedules_scheduled_date ON public.collection_schedules (scheduled_date);
CREATE INDEX IF NOT EXISTS idx_schedules_status ON public.collection_schedules (status);
CREATE INDEX IF NOT EXISTS idx_schedules_date_status ON public.collection_schedules (scheduled_date, status);
CREATE INDEX IF NOT EXISTS idx_daily_approvals_date ON public.daily_collection_approvals (collection_date DESC);
CREATE INDEX IF NOT EXISTS idx_payments_loan_date ON public.payment_transactions (loan_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_payments_customer_date ON public.payment_transactions (customer_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payment_transactions (status);
CREATE INDEX IF NOT EXISTS idx_payments_created_at ON public.payment_transactions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON public.audit_logs (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_loan_id ON public.audit_logs (loan_id);
CREATE INDEX IF NOT EXISTS idx_audit_customer_id ON public.audit_logs (customer_id);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON public.audit_logs (created_at DESC);
