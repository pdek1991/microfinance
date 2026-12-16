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
