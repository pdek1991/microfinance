-- ============================================================================
-- sql_commands.sql
-- Operational SQL Commands Reference for Supabase SQL Editor
-- ============================================================================

-- 1. VERIFY TABLES & RLS
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;

SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

-- 2. LIST USERS & ROLES (pdek and dmkadam are ADMIN)
SELECT id, username, full_name, email, role, is_active, created_at
FROM public.profiles
ORDER BY created_at ASC;

-- 3. DAILY OPERATIONS & RECONCILIATION
SELECT
  c.customer_code,
  c.full_name,
  l.loan_code,
  l.term_number,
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
ORDER BY c.full_name;

-- 4. DAILY APPROVAL STATUS
SELECT collection_date, status, total_expected, total_collected, received_count, not_received_count, approved_at
FROM public.daily_collection_approvals
ORDER BY collection_date DESC
LIMIT 30;

-- 5. VIEW AUDIT TRAIL
SELECT
  al.created_at AT TIME ZONE 'Asia/Kolkata' AS ist_time,
  al.entity_type,
  al.action,
  al.field_name,
  al.reason,
  p.username AS actor_username
FROM public.audit_logs al
LEFT JOIN public.profiles p ON p.id = al.actor_profile_id
ORDER BY al.created_at DESC
LIMIT 50;
