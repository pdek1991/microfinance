-- ============================================================================
-- sql_commands.sql
-- Operational SQL Commands Reference for Supabase SQL Editor
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. VERIFY SCHEMA & TABLES (Run after setup.sql / migrations)
-- ----------------------------------------------------------------------------
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;

-- Verify RLS is enabled on all 18 tables
SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

-- Verify partial unique index enforcing ONE ACTIVE LOAN per customer
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'idx_one_active_loan_per_customer';

-- ----------------------------------------------------------------------------
-- 2. FIRST ADMIN BOOTSTRAP & ROLE MANAGEMENT
-- ----------------------------------------------------------------------------
-- Option A: Set bootstrap email BEFORE the first admin signs up
INSERT INTO public.application_settings (setting_key, setting_value, description)
VALUES (
  'admin_bootstrap_email',
  '{"email": "admin@yourcompany.com"}'::jsonb,
  'Email address automatically promoted to ADMIN on signup'
)
ON CONFLICT (setting_key)
DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = NOW();

-- Option B: Promote an existing signed-up user to ADMIN (SQL Editor only)
UPDATE public.profiles
SET role = 'ADMIN', is_active = true
WHERE email = 'admin@yourcompany.com';

-- Promote a user to STAFF
UPDATE public.profiles
SET role = 'STAFF', is_active = true
WHERE email = 'staff@yourcompany.com';

-- List all web users and roles
SELECT id, full_name, email, role, is_active, created_at
FROM public.profiles
ORDER BY created_at ASC;

-- ----------------------------------------------------------------------------
-- 3. AUTHORIZE TELEGRAM GROUP & MEMBERS
-- ----------------------------------------------------------------------------
-- Register the ONLY allowed Telegram Group ID (negative integer for supergroups)
INSERT INTO public.telegram_authorized_groups (telegram_group_id, group_title, is_active, require_finish_confirm)
VALUES (-1001234567890, 'दैनिक वसुली गट (Daily Collection Group)', true, true)
ON CONFLICT (telegram_group_id)
DO UPDATE SET group_title = EXCLUDED.group_title, is_active = true;

-- Authorize a Telegram Admin (can /confirm, /cancel, approve duplicates)
INSERT INTO public.telegram_authorized_users (telegram_user_id, telegram_username, full_name, telegram_role, is_active)
VALUES (111222333, 'rahul_admin', 'राहुल देशमुख', 'TELEGRAM_ADMIN', true)
ON CONFLICT (telegram_user_id)
DO UPDATE SET telegram_role = EXCLUDED.telegram_role, is_active = true;

-- Authorize a Telegram Collector (can submit /batch, /pay, /finish)
INSERT INTO public.telegram_authorized_users (telegram_user_id, telegram_username, full_name, telegram_role, is_active)
VALUES (444555666, 'suresh_collector', 'सुरेश जाधव', 'TELEGRAM_COLLECTOR', true)
ON CONFLICT (telegram_user_id)
DO UPDATE SET telegram_role = EXCLUDED.telegram_role, is_active = true;

-- ----------------------------------------------------------------------------
-- 4. DAILY OPERATIONS & RECONCILIATION QUERIES
-- ----------------------------------------------------------------------------
-- Generate today's schedules idempotently for all ACTIVE loans
SELECT public.generate_daily_schedules(NULL, NULL) AS newly_created_rows;

-- Check today's IST collection reconciliation across all active loans
SELECT
  c.customer_code,
  c.full_name,
  l.loan_code,
  cs.scheduled_date,
  cs.expected_amount,
  cs.actual_received_amount,
  cs.status,
  l.remaining_contractual_repayment
FROM public.collection_schedules cs
JOIN public.loans l ON l.id = cs.loan_id
JOIN public.customers c ON c.id = cs.customer_id
WHERE cs.scheduled_date = public.ist_today()
  AND l.status = 'ACTIVE'
ORDER BY c.customer_code;

-- Verify zero balance drift (Audit check: stored remaining vs computed remaining)
SELECT
  l.loan_code,
  l.total_contractual_repayment,
  l.total_actual_received AS stored_received,
  COALESCE(SUM(pt.amount) FILTER (WHERE pt.status = 'COMMITTED'), 0) AS computed_received,
  l.remaining_contractual_repayment AS stored_remaining
FROM public.loans l
LEFT JOIN public.payment_transactions pt ON pt.loan_id = l.id
GROUP BY l.id
HAVING l.total_actual_received <> COALESCE(SUM(pt.amount) FILTER (WHERE pt.status = 'COMMITTED'), 0);

-- Recalculate a specific loan's balances if ever needed after manual DB inspection
-- SELECT * FROM public.recalculate_loan_balances('<LOAN_UUID>');

-- ----------------------------------------------------------------------------
-- 5. VIEW AUDIT TRAIL & DUPLICATE ALERTS
-- ----------------------------------------------------------------------------
SELECT
  al.created_at AT TIME ZONE 'Asia/Kolkata' AS ist_time,
  al.entity_type,
  al.action,
  al.field_name,
  al.reason,
  p.email AS actor_email
FROM public.audit_logs al
LEFT JOIN public.profiles p ON p.id = al.actor_profile_id
ORDER BY al.created_at DESC
LIMIT 50;

-- Check Telegram entries currently held in NEEDS_REVIEW / DUPLICATE
SELECT
  cb.batch_code,
  cbe.line_number,
  cbe.raw_line,
  cbe.entry_status,
  cbe.error_code,
  cbe.error_message_mr
FROM public.collection_batch_entries cbe
JOIN public.collection_batches cb ON cb.id = cbe.batch_id
WHERE cbe.entry_status IN ('NEEDS_REVIEW', 'DUPLICATE', 'INVALID')
ORDER BY cbe.created_at DESC;
