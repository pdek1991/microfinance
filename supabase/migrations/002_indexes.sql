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
