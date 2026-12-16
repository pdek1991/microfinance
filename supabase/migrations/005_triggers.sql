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
