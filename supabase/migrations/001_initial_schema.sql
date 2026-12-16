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
