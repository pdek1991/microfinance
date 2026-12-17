# मायक्रोफायनान्स कर्ज व दैनिक वसुली व्यवस्थापन प्रणाली
# Microfinance Loan & Daily Collection Management System

A production-ready, auditable digital replacement for handwritten microfinance loan and daily collection registers built with **Next.js App Router (TypeScript)**, **Tailwind CSS**, **Supabase PostgreSQL (Auth + RLS + Atomic RPCs)**, **Telegram Bot Webhook**, and **Server-Side Marathi A4 PDF / CSV Reports**, defaulting to **Marathi (`मराठी`)** with a **top-right `मराठी | English` switcher tab**.

----

## 1. Key Features

- **Bilingual Marathi-First UI (`मराठी` / `English`)**: Full website defaults to Marathi with an instant top-right language switcher tab.
- **Independent Customer Accounts**: Unique `CUST-XXXX` IDs, search by name/mobile/ID, identical names & duplicate mobiles allowed without auto-merging, archive instead of delete.
- **Configurable Loan Plans & Snapshot Origination**:
  - `₹40,000` Plan: `₹1,000 × 60 days = ₹60,000`
  - `₹30,000` Plan: `₹900 × 50 days = ₹45,000`
  - `₹20,000` Plan: `₹500 × 60 days = ₹30,000`
  - Original Principal and Remaining Contractual Repayment are strictly separated.
- **Atomic Financial Integrity**: Integer-paise calculations in TypeScript + PostgreSQL `NUMERIC(14,2)` + atomic PL/pgSQL RPCs (`post_payment_transaction`, `reverse_payment_transaction`, `close_or_preclose_loan`, `renew_loan`), immutable ledger triggers, and database-level **one-active-loan-per-customer** partial unique index.
- **Daily Schedules & Notebook-Style A4 Ledger**: Idempotent daily schedule generation, partial payments, missed marking (never auto-marked missed from absent Telegram lines), 11-column printable A4 notebook ledger.
- **Telegram Group Operations**: Group/sender/membership validation, `/pay`, `/batch`, `/finish`, `/preview`, `/confirm BATCH-ID`, `/cancel BATCH-ID`, `/status`, `/help`, same-day cross-channel duplicate detection, missing customer reconciliation, and post-commit Marathi notifications.
- **Reports & Auditability**: Server-side A4 PDFs with bundled `NotoSansDevanagari` fonts, UTF-8 BOM CSV exports, immutable `audit_logs`, and RBAC (`ADMIN`, `STAFF`, `GUEST`).

---

## 2. Mandatory Financial & Security Rules

1. **No Floating-Point Money Math**: All arithmetic uses integer paise in TypeScript and `NUMERIC(14,2)` in PostgreSQL.
2. **Principal vs Contractual Repayment**: Never label remaining contractual repayment as remaining principal.
3. **One Active Loan Rule**: Enforced at the PostgreSQL index layer (`idx_one_active_loan_per_customer`). New loans are blocked until the active loan is `COMPLETED` or `PRECLOSED`.
4. **Immutable Transactions**: Committed `payment_transactions` cannot be edited or deleted. Corrections require an Admin `payment_reversals` record.
5. **No Silent Forgiveness**: Preclosures where `settlement_received < outstanding` require an explicit Admin `financial_adjustments` record with a mandatory reason.
6. **Duplicate Protection**: Same-day payments for the same loan are blocked unless an Admin explicitly approves an Additional Payment with a reason. Replayed Telegram webhooks (`telegram_update_id`) are ignored idempotently.
7. **Telegram Safety**: Private chats and non-whitelisted groups are rejected. Missing Telegram entries stay `PENDING` (never auto-marked `MISSED`). Success notifications are sent **only after** database commit.
8. **Strict RBAC & RLS**: `GUEST` is read-only. No user can change their own role (enforced in API + PostgreSQL trigger).

---

## 3. Prerequisites

- **Node.js**: `v20.x` or `v22.x` / `v24.x` (tested on Node `v24.14.1` and `npm 11.11.0`)
- **Supabase Project**: PostgreSQL + Supabase Auth
- **Telegram Bot**: Created via `@BotFather`
- **Vercel Account**: For serverless hosting

---

## 4. Local Setup (Windows PowerShell)

```powershell
# 1. Install dependencies
npm install

# 2. Copy environment template and fill in your credentials
Copy-Item .env.example .env.local

# 3. Run typecheck, lint, and automated tests
npm run typecheck
npm run lint
npm test

# 4. Start development server
npm run dev
```

Open `http://localhost:3000`.

---

## 5. Supabase Database Setup & SQL Execution Order

### Option A: Supabase SQL Editor (Recommended)

Run the scripts in **exact numeric order** inside **Supabase Dashboard → SQL Editor**:

1. `supabase/migrations/001_initial_schema.sql` — Sequences & 18 normalized tables
2. `supabase/migrations/002_indexes.sql` — Indexes & `idx_one_active_loan_per_customer`
3. `supabase/migrations/003_functions.sql` — Atomic RPCs (`recalculate_loan_balances`, `generate_daily_schedules`, `create_loan_with_schedule`, `post_payment_transaction`, `reverse_payment_transaction`, `close_or_preclose_loan`, `renew_loan`)
4. `supabase/migrations/004_rls_policies.sql` — Row Level Security policies for `ADMIN`, `STAFF`, `GUEST`
5. `supabase/migrations/005_triggers.sql` — Immutability guards, role-escalation block, auto-profile creation
6. `supabase/migrations/006_seed_loan_plans.sql` — Standard loan plans & default settings

*(Alternatively, execute the combined ordered file `supabase/setup.sql` once on a fresh database.)*

**Optional Staging Demo Data (NEVER run in production):**
Run `supabase/seed.sql` only in local/staging environments to create 3 sample customers and 2 sample loans.

### Option B: Schema Generation & CLI Commands

See `supabase/SQL_COMMANDS.md` and `supabase/sql_commands.sql` for:
- Supabase CLI migration & schema generation commands (`npx supabase db push`, `npx supabase gen types typescript`, `npx supabase db dump`)
- Operational SQL queries (first-admin bootstrap, Telegram group/user authorization, balance drift verification, daily reconciliation).

---

## 6. Authentication & First Admin Setup

1. Configure `ADMIN_BOOTSTRAP_EMAIL` in `.env.local` / Vercel Environment Variables (or insert `admin_bootstrap_email` into `application_settings`).
2. Visit `/login` and sign up with that email.
3. The first user (when zero active Admins exist) is automatically assigned the `ADMIN` role.
4. All subsequent signups default to `GUEST` until promoted to `STAFF` or `ADMIN` via `/users`.

---

## 7. Telegram Setup Summary

1. Create bot with `@BotFather` (`/newbot`), disable privacy mode (`/setprivacy` → `Disable`) so the bot can read group batches.
2. Add the bot to your collection group and promote it to Group Admin.
3. Register the Telegram Group ID and authorized members in `/telegram` (or via `supabase/sql_commands.sql`).
4. Register webhook after Vercel deploy:
   ```powershell
   Invoke-RestMethod -Uri "https://api.telegram.org/bot$env:TELEGRAM_BOT_TOKEN/setWebhook" -Method Post -ContentType "application/json" -Body '{"url":"https://YOUR-VERCEL-DOMAIN.vercel.app/api/telegram/webhook","secret_token":"YOUR_TELEGRAM_WEBHOOK_SECRET"}'
   ```
See `docs/TELEGRAM_SETUP.md` for full details.

---

## 8. Environment Variables (`.env.example`)

| Variable | Side | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server Only** | Admin DB / RPC & webhook execution |
| `TELEGRAM_BOT_TOKEN` | **Server Only** | Telegram Bot API token |
| `TELEGRAM_WEBHOOK_SECRET` | **Server Only** | Validates `X-Telegram-Bot-Api-Secret-Token` |
| `TELEGRAM_BOT_USERNAME` | Server | Bot handle |
| `TELEGRAM_GROUP_ID` | Server | Primary authorized Telegram group ID |
| `NEXT_PUBLIC_APP_URL` | Public | Deployed URL |
| `APP_NAME` | Public | App title |
| `APP_TIMEZONE` | Server/Client | `Asia/Kolkata` |
| `DEFAULT_CURRENCY` | Server/Client | `INR` |
| `ADMIN_BOOTSTRAP_EMAIL` | **Server Only** | First admin bootstrap email |

---

## 9. Project Structure

```text
app/
  dashboard/         # KPIs, trends, filters, quick actions
  customers/         # Search, register, archive, [id] loan history
  loans/             # Loans list, plans/, [id]/ledger/ (A4 notebook)
  collections/       # Daily schedules, payment posting, missed review
  calendar/          # Color-coded transaction calendar
  reports/           # A4 Marathi PDF & CSV reports
  telegram/          # Groups, users, batches, reconciliation, logs
  users/             # Admin role management
  audit-logs/        # Immutable audit trail
  settings/          # Company branding & Telegram options
  guide/             # In-app Marathi & English User Guide
  api/               # Route handlers (auth, loans, payments, telegram, reports)
components/          # AppShell, top-right LanguageSwitcher, UI primitives
lib/
  calculations/      # Zero-float integer paise & IST date utilities
  i18n/              # Marathi (default) & English dictionaries
  permissions/       # Server-side RBAC & error mapping
  reports/           # Server-side pdfkit (Devanagari) & BOM CSV
  supabase/          # SSR, browser, middleware, service-role clients
  telegram/          # Parser, Marathi templates, webhook service
  validation/        # Zod schemas
supabase/
  migrations/        # 001..006 ordered SQL migrations
  setup.sql          # Combined one-shot setup script
  seed.sql           # Optional demo seed data
  sql_commands.sql   # Operational SQL commands reference
  SQL_COMMANDS.md    # Schema generation & SQL commands guide
tests/               # Vitest suite covering all 22+ mandatory scenarios
docs/                # Marathi User Guide, Architecture, Telegram, Financial Rules, Deployment
```

---

## 10. Documentation Index

- **मराठी वापरकर्ता मार्गदर्शिका (User Guide in Marathi)**: [`docs/USER_GUIDE_MARATHI.md`](./docs/USER_GUIDE_MARATHI.md)
- **SQL & Schema Generation Commands**: [`supabase/SQL_COMMANDS.md`](./supabase/SQL_COMMANDS.md)
- **System Architecture**: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)
- **Financial & Integrity Rules**: [`docs/FINANCIAL_RULES.md`](./docs/FINANCIAL_RULES.md)
- **Telegram Bot Setup**: [`docs/TELEGRAM_SETUP.md`](./docs/TELEGRAM_SETUP.md)
- **Vercel Deployment & Backups**: [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md)
