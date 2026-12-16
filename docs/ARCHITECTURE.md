# Architecture Documentation

## 1. System Overview

The Microfinance Loan & Daily Collection Management System is designed for **Vercel serverless deployment** paired with **Supabase PostgreSQL** and **Supabase Auth**. There are no always-on worker processes, Redis queues, or local filesystem dependencies.

## 2. Core Data Flows

### Frontend Flow
```text
UI (Marathi/English React Components) → Fetch API / Route Handlers → Zod Validation → RBAC Check → PostgreSQL RPC → Re-fetch Committed State → Render
```

### Backend Financial Write Flow
```text
API Route Handler → requireRole(['ADMIN','STAFF']) → Zod Schema → Supabase Service-Role RPC (PL/pgSQL Transaction + FOR UPDATE Lock) → Recalculate Loan & Schedule Balances → Audit Log Insert → Response
```

### Telegram Webhook Flow
```text
Telegram Update → Verify X-Telegram-Bot-Api-Secret-Token → Idempotency Check (telegram_processed_messages) → Reject Private Chats & Unauthorized Groups → Verify Sender Role & Live Group Membership → Parse Command → Validate Lines (Hold Ambiguous/Duplicates in NEEDS_REVIEW/DUPLICATE) → /finish Reconciliation → /confirm Atomic Commit → Post-Commit Marathi Confirmations
```

## 3. Security Layers

1. **Middleware & Session**: `middleware.ts` + `lib/supabase/middleware.ts` refreshes Supabase Auth cookies and redirects unauthenticated page visitors to `/login`.
2. **Server-Side RBAC**: `lib/permissions/roles.ts` enforces `ADMIN`, `STAFF`, and `GUEST` roles on every Route Handler.
3. **PostgreSQL Row Level Security**: `supabase/migrations/004_rls_policies.sql` enforces table-level isolation directly in PostgreSQL.
4. **Immutability Triggers**: `supabase/migrations/005_triggers.sql` blocks self-role escalation, prevents deleting customers with financial history, and blocks editing/deleting financial transactions and audit logs.
5. **Service-Role Isolation**: `SUPABASE_SERVICE_ROLE_KEY` and `TELEGRAM_BOT_TOKEN` are strictly restricted to server-side modules.
