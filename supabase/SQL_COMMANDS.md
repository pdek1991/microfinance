# SQL Commands & Schema Generation Guide

This document contains the exact **schema generation commands**, **SQL execution order**, **mandatory database rules**, and **operational SQL commands** for the Microfinance Loan & Daily Collection Management System.

---

## 1. Mandatory Database & Schema Rules

1. **Ordered Execution**: Always execute `001` through `006` in strict sequence (or run `supabase/setup.sql` on a clean database).
2. **Never Use Floating-Point Money**: Monetary columns use `NUMERIC(14,2)` in PostgreSQL and exact integer paise in application logic.
3. **One Active Loan Rule**: Enforced in PostgreSQL via partial unique index `idx_one_active_loan_per_customer ON loans (customer_id) WHERE status = 'ACTIVE'`. Never drop this index.
4. **Immutable Financial Ledger**: Triggers forbid `DELETE` on `payment_transactions`, `customers` (with history), `audit_logs`, `payment_reversals`, `loan_closures`, and `loan_renewals`.
5. **No Demo Seed in Production**: Never execute `supabase/seed.sql` in production. Production databases should only run `001`–`006` (`setup.sql`).
6. **Atomic RPCs**: All financial writes (`post_payment_transaction`, `reverse_payment_transaction`, `close_or_preclose_loan`, `renew_loan`, `create_loan_with_schedule`) must execute inside PostgreSQL transactional RPC functions.

---

## 2. Schema Generation & Supabase CLI Commands (Windows PowerShell)

If you use the **Supabase CLI** alongside or instead of the SQL Editor:

```powershell
# 1. Login to Supabase CLI
npx supabase login

# 2. Link your local repository to your Supabase project
npx supabase link --project-ref YOUR_PROJECT_REF

# 3. Push all ordered migrations (001..006) to remote Supabase PostgreSQL
npx supabase db push

# 4. Generate TypeScript database types directly from your live schema
npx supabase gen types typescript --linked > types/supabase.generated.ts

# 5. Create a new future migration file (if extending the schema)
npx supabase migration new add_new_feature_name

# 6. Verify schema diff before pushing
npx supabase db diff
```

### Regenerating `supabase/setup.sql` after modifying migrations

```powershell
$header = "-- setup.sql - Master Ordered Setup Script`n`n"
$body = (Get-ChildItem "supabase\migrations\*.sql" | Sort-Object Name | ForEach-Object { Get-Content $_.FullName -Raw }) -join "`n`n"
Set-Content -Path "supabase\setup.sql" -Value ($header + $body) -Encoding UTF8
```

---

## 3. Supabase SQL Editor Execution Order

Run inside **Supabase Dashboard → SQL Editor**:

1. `supabase/migrations/001_initial_schema.sql`
2. `supabase/migrations/002_indexes.sql`
3. `supabase/migrations/003_functions.sql`
4. `supabase/migrations/004_rls_policies.sql`
5. `supabase/migrations/005_triggers.sql`
6. `supabase/migrations/006_seed_loan_plans.sql`

*(Or paste `supabase/setup.sql` directly into SQL Editor and run once.)*

---

## 4. Operational SQL Commands (`supabase/sql_commands.sql`)

All operational queries are stored in `supabase/sql_commands.sql`. Highlights:

- **Verify 18 Tables & RLS**:
  ```sql
  SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;
  ```
- **Bootstrap / Promote First Admin**:
  ```sql
  UPDATE public.profiles SET role = 'ADMIN', is_active = true WHERE email = 'admin@yourcompany.com';
  ```
- **Authorize Telegram Group & Users**:
  ```sql
  INSERT INTO public.telegram_authorized_groups (telegram_group_id, group_title, is_active)
  VALUES (-1001234567890, 'दैनिक वसुली गट', true)
  ON CONFLICT (telegram_group_id) DO UPDATE SET is_active = true;

  INSERT INTO public.telegram_authorized_users (telegram_user_id, full_name, telegram_role, is_active)
  VALUES (111222333, 'Admin Name', 'TELEGRAM_ADMIN', true)
  ON CONFLICT (telegram_user_id) DO UPDATE SET telegram_role = 'TELEGRAM_ADMIN', is_active = true;
  ```
- **Idempotently Generate Daily Schedules**:
  ```sql
  SELECT public.generate_daily_schedules(NULL, NULL);
  ```
- **Audit Zero Balance Drift**:
  ```sql
  SELECT l.loan_code, l.total_actual_received,
         COALESCE(SUM(pt.amount) FILTER (WHERE pt.status = 'COMMITTED'), 0) AS computed
  FROM public.loans l
  LEFT JOIN public.payment_transactions pt ON pt.loan_id = l.id
  GROUP BY l.id
  HAVING l.total_actual_received <> COALESCE(SUM(pt.amount) FILTER (WHERE pt.status = 'COMMITTED'), 0);
  ```

---

## 5. Backup & Restore Commands (Supabase CLI / Postgres)

```powershell
# Full schema + data backup (using Supabase CLI)
npx supabase db dump --linked -f backups/schema_and_roles.sql
npx supabase db dump --linked --data-only -f backups/data_backup.sql
```
