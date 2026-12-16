# Microfinance Loan & Daily Collection Management System

## Master Build Prompt --- Next.js, Vercel, Supabase and Telegram

## 1. Role and objective

Act as a senior full-stack architect, financial application engineer,
PostgreSQL/Supabase specialist, security engineer and UI/UX designer.

Build a complete, production-ready web application that replaces
handwritten microfinance loan and daily collection registers. The
application must support independent customers, multiple historical
loans, daily collection schedules, actual payment tracking, partial
payments, missed payments, full closure, preclosure, renewal, Telegram
group-based payment entry, duplicate detection, reconciliation, PDF/CSV
reports and auditable corrections.

This is a financial record-management application. Accuracy,
auditability and prevention of incorrect transactions take priority over
processing speed. Never process an ambiguous, invalid, duplicated or
inconsistent financial entry. Explain the issue to the operator in
Marathi through Telegram and in the web application.

## 2. Mandatory technology stack

-   Frontend: Next.js App Router and TypeScript.
-   UI: Tailwind CSS and shadcn/ui.
-   Backend: Next.js server-side Route Handlers / Server Actions.
-   Database: Supabase PostgreSQL.
-   Authentication: Supabase Auth.
-   Authorization: PostgreSQL Row Level Security (RLS) plus server-side
    role checks.
-   Hosting: Vercel.
-   Messaging: Telegram Bot API using a secure webhook.
-   Validation: Zod.
-   Reports: server-side PDF generation and CSV export.
-   Timezone: `Asia/Kolkata`.
-   Currency: INR (₹).

Use stable, mutually compatible package versions. Keep the architecture
Vercel serverless compatible. Do not introduce Kubernetes, Redis, a
separate always-on backend, or unnecessary infrastructure. Do not rely
on persistent local filesystem storage or server memory between
requests.

## 3. Core customer management

Every customer is a separate entity with a unique Customer ID.

Customer fields: - Customer ID (UUID internally; human-readable display
ID). - Full name. - Mobile number. - Address. - Registration date. -
Optional reference/identification field. - Notes. - Active/archived
status. - Created/updated timestamps and user IDs.

Requirements: - Search by name, mobile number and Customer ID. - Allow
identical names and duplicate mobile numbers if business policy
requires; never auto-merge customers. - If a search returns multiple
matches, require Customer ID or mobile number to disambiguate. - Each
customer has independent loan history. - Never delete customers with
financial history; archive them. - A customer can have multiple loans
over time, but by default only one active loan at a time.

## 4. Loan plans and calculation engine

Create configurable loan plans. Initial example plans:

    Principal   Daily installment   Duration   Total repayment
  ----------- ------------------- ---------- -----------------
      ₹40,000              ₹1,000    60 days           ₹60,000
      ₹30,000                ₹900    50 days           ₹45,000
      ₹20,000                ₹500    60 days           ₹30,000

Formula:

`Total Contractual Repayment = Daily Installment × Duration`

`Remaining Contractual Repayment = Total Contractual Repayment − Valid Payments Received − Approved Settlement Adjustments`

Use PostgreSQL `NUMERIC` or integer paise. Never use floating-point
arithmetic for money.

Keep these concepts separate: - Original Principal. - Total Contractual
Repayment. - Total Actual Payments Received. - Remaining Contractual
Repayment. - Principal Outstanding, only if a separately defined and
approved allocation policy exists.

Do not incorrectly label remaining contractual repayment as remaining
principal. Until a principal/interest allocation rule is explicitly
configured, show principal as the original amount and show contractual
repayment outstanding separately.

Each loan must store a snapshot of its plan values at origination.
Changing a plan must not change existing loans. Admins can create, edit
and disable plans for future loans.

## 5. Daily collection schedules

Automatically generate individual scheduled collection entries for every
active loan, with: - Customer ID and Loan ID. - Serial/day number. -
Scheduled date. - Expected amount. - Actual received amount (derived
from posted transactions). - Payment status. - Running contractual
balance. - Notes and audit metadata.

Generate schedules idempotently: rerunning generation must not create
duplicate schedule rows. Allow generation and viewing for all active
loans or a selected customer/loan/date.

Important rules: - Expected payment is not actual money received. - Only
committed, valid payment transactions reduce the balance. - A
missed/unreceived payment does not reduce the balance. - Keep missed and
pending schedule records for history. - Do not silently shift future
dates after a missed payment. - Permit historical entries only after
date and loan validation. - Support partial and additional payments, but
apply same-date duplicate controls described below. - Do not generate
payable future entries for completed, preclosed or cancelled loans.

Statuses should include Pending, Paid, Partially Paid, Missed,
Cancelled, Reversed. Preserve the difference between schedule status and
transaction status.

## 6. Payment transactions and financial integrity

Every payment must belong to one specific Loan ID. Never post a payment
only against a customer without resolving the exact loan.

Use immutable transaction records. Do not edit or delete a committed
payment. Corrections must use a reversal transaction and, if needed, a
new corrected payment.

Every payment should include: - Unique transaction ID. - Customer ID and
Loan ID. - Payment date (business date). - Actual amount received. -
Payment channel/source (web, Telegram, etc.). - Telegram
group/user/message/update IDs where applicable. - Idempotency key. -
Entered/approved by. - Created timestamp. - Notes and status.

Implement atomic database transactions/RPC functions for payment
posting, reversal, closure, renewal and adjustments. Recalculate
balances from valid transactions and approved adjustments. Never trust a
balance supplied by the browser or Telegram message.

## 7. Partial payments and additional payments

Example: expected daily installment ₹1,000; actual amount received ₹500.

-   Record ₹500 only.
-   Reduce remaining contractual repayment by ₹500 only.
-   Mark the schedule Partially Paid.
-   Show expected ₹1,000, received ₹500 and unpaid daily amount ₹500.
-   Preserve the actual transaction and running balance.

If the customer pays multiple times on the same date, do not
automatically reject as a duplicate solely because the date matches.
Flag it for review and require an authorized user to explicitly select
"Additional Payment", enter a reason and confirm. Store each payment
separately. A repeated Telegram update/message must never create a
second transaction.

## 8. Missed payments

If no payment is reported: - Keep the schedule Pending until reviewed. -
An authorized operator can mark it Missed / Not Received. - Do not
create a payment transaction. - Do not deduct expected amount from the
balance. - Preserve the schedule record. - A later actual payment may be
entered against the appropriate date through an authorized
historical-payment workflow. - Never infer that a missing Telegram line
means the customer did not pay.

## 9. Renewal and new-loan restriction

A customer may receive a new loan only after the old loan is fully
closed, by default.

Example: - Old Loan LN-0001: total repayment ₹60,000. - Actual valid
receipts: ₹40,000. - Remaining contractual repayment: ₹20,000. - Attempt
to create a new loan: BLOCK. - After the outstanding settlement is fully
received and the old loan is closed: allow a new loan with a new Loan ID
and new schedule.

Renewal workflow: 1. Display old loan summary and full ledger. 2. Show
total repayment, actual receipts and outstanding. 3. Record actual
settlement received. 4. If settlement differs from outstanding, require
authorized adjustment, reason and audit record. 5. Close old loan only
when fully settled or an approved settlement adjustment brings it to
zero. 6. Create a new independent loan with new Loan ID and new start
date. 7. Preserve all old loan schedules, payments, closure and
adjustment history.

Enforce the one-active-loan rule in the database transaction layer, not
only in the UI. Do not allow staff to bypass it.

## 10. Full closure and preclosure

Provide a dedicated Preclose/Close Loan workflow.

Example: - Total contractual repayment: ₹60,000. - Actual receipts to
date: ₹40,000. - Calculated outstanding: ₹20,000.

The operator enters: - Closure date. - Actual settlement amount
received. - Payment mode/reference. - Remarks.

If ₹20,000 is received: - Record the settlement as a payment
transaction. - Mark the loan Preclosed/Completed according to the
closure reason. - Cancel future scheduled entries without deleting
them. - Preserve all previous transactions and schedules. - Generate a
closure receipt. - Update dashboard and notify Telegram group.

If ₹18,000 is received against ₹20,000 outstanding, do not mark the loan
closed. If an agreed discount/adjustment is permitted, require Admin
approval, reason and a separate adjustment record. Never silently
forgive or invent an amount.

## 11. Manual overrides and audit trail

Allow authorized administrators to correct permitted fields, including
schedule date, expected amount, plan parameters for a loan, settlement
amount and payment classification.

Do not overwrite financial transactions or derived balances. Use
explicit adjustment/reversal records.

For every override store: - Entity and field changed. - Original
value. - New value. - Reason. - User ID. - Timestamp. - Related Customer
ID and Loan ID. - Approval details if required.

Clearly distinguish system-calculated, user-entered and manually
overridden values. Recalculate derived balances after approved changes.

## 12. Telegram group bot --- security

Connect one Telegram bot to a configured Telegram group.

Only the configured group is allowed. Reject private chats and all other
groups for financial operations.

For each incoming message: - Validate exact Telegram Group ID. -
Validate sender Telegram User ID. - Verify current group membership. -
Verify application authorization role. - Validate command and payload. -
Log the Telegram update/message IDs.

Roles: - Telegram Admin: confirm batches, approve additional same-day
payments, corrections, preclosure and configuration. - Telegram
Collector: submit batches and request validation. - Telegram Viewer:
view permitted reports and notifications.

Group membership alone must not grant financial write permission.
Recheck membership before committing financial operations. Configure
Telegram bot privacy and group permissions appropriately. If ordinary
group messages must be read, document and configure the required privacy
settings. Bot replies and confirmations should be posted in the
authorized group.

## 13. Telegram message formats

Primary formats must be comma-separated or pipe-separated.
Space-separated parsing is supported only when unambiguous and must
require preview/confirmation.

Single payment:

``` text
/pay
Rahul Patil, 1000, 12/12/2026
```

Batch with common date:

``` text
/batch
DATE: 12/12/2026

Rahul Patil, 1000
Suresh More, 900
Amit Jadhav, 1000
```

Multiple dates:

``` text
/batch

Rahul Patil, 1000, 10/12/2026
Rahul Patil, 1000, 11/12/2026
Rahul Patil, 1000, 12/12/2026
Suresh More, 900, 12/12/2026
```

Pipe-separated, preferred for reliable parsing:

``` text
/pay
CUST-0001 | LN-0001 | 1000 | 12/12/2026
```

Space-separated example:

``` text
/pay Rahul Patil 1000 12/12/2026
```

Parser requirements: - Support multiple lines and customers. - Support
explicit dates and common batch date. - Detect malformed dates and
amounts. - Detect ambiguous customer names. - Detect multiple active
loans. - Prefer Customer ID and Loan ID. - Never guess customer or
loan. - Hold uncertain lines in NEEDS_REVIEW. - Do not create financial
transactions during parsing or preview.

## 14. Telegram batch lifecycle and confirmation

Use statuses: RECEIVED, PARSING, VALIDATING, PREVIEW_READY,
AWAITING_CONFIRMATION, PROCESSING, PARTIALLY_PROCESSED, COMPLETED,
REJECTED, CANCELLED.

Workflow: 1. Authorized member submits `/batch`. 2. Create a unique
Batch ID. 3. Parse each line. 4. Validate customer, loan, date, amount
and schedule. 5. Check web-entered and Telegram-entered payments. 6.
Detect duplicate messages and possible same-day duplicates. 7. Reconcile
submitted entries against all active loan schedules for the selected
date. 8. Display preview and missing customers. 9. Require `/finish` to
close input and run reconciliation. 10. Require authorized Admin
`/confirm BATCH-ID` before posting. 11. Process each eligible entry
atomically. 12. Record individual success/failure results. 13. Update
web application from committed database data. 14. Send one Marathi
confirmation per successful customer. 15. Send final batch summary.

Commands: - `/batch` --- start a batch. - `/finish` --- finish input and
reconcile. - `/preview` --- show batch preview. - `/confirm BATCH-ID`
--- confirm eligible entries. - `/cancel BATCH-ID` --- cancel
unprocessed entries. - `/status` --- show processing status. - `/help`
--- show formats.

A preview must never post payments. Incomplete batches must not be
processed. Direct processing for a single unambiguous payment may be
enabled only by an Admin setting; it must still pass all validations and
idempotency checks.

Process valid entries independently. One invalid line should not
silently corrupt or cancel unrelated valid lines. Clearly report partial
batch results.

## 15. Duplicate detection

Check: - Customer ID. - Loan ID. - Payment date. - Existing committed
payment transactions. - Source and external transaction reference. -
Telegram Update ID. - Telegram Message ID. - Idempotency key. - Batch
ID.

Rules: 1. Replayed Telegram webhook/update must be idempotent. 2. A
payment already recorded for the same loan/date must be flagged for
review. 3. Do not automatically post a second same-day payment. 4. A
genuine additional/partial payment may be accepted only after authorized
confirmation and reason. 5. Keep each genuine payment as a separate
transaction. 6. Never overwrite the original transaction. 7. Check both
Telegram and manual web entries to prevent cross-channel duplicates.

Duplicate alert in Marathi:

``` text
⚠️ DUPLICATE PAYMENT ALERT

ग्राहक: राहुल पाटील
दिनांक: 12/12/2026

आधी जमा: ₹1,000
नवीन नोंद: ₹1,000

स्थिती: DUPLICATE / NEEDS REVIEW

नवीन व्यवहार सेव्ह केलेला नाही.
आधीची नोंद सुरक्षित आहे.
कृपया तपासणी करा.
```

## 16. Daily reconciliation and missing customers

Daily schedules must be generated for all active loans.

After `/finish`, compare the Telegram batch with all applicable active
loan schedules for the selected date.

Example: - Active loans: 30. - Telegram entries: 25. - Missing entries:
5.

Show missing Customer IDs, names, Loan IDs and expected amounts.

Important: - Missing Telegram entry is not proof of non-payment. - Do
not create a payment for a missing customer. - Keep missing schedule
Pending. - Do not automatically mark it Missed. - Ask operator to
review. - Allow "Keep Pending" or "Mark as Not Received". - Only
authorized users can mark Missed. - Never delete an entry because it is
missing from Telegram.

If an incorrect entry must be removed from the financial total, use
reversal/correction; preserve the original audit trail.

## 17. Marathi Telegram notifications

After each committed payment, send a separate message in Marathi.

Success:

``` text
✅ पेमेंट यशस्वीरीत्या नोंदवले

ग्राहकाचे नाव: राहुल पाटील
Loan ID: LN-0001
दिनांक: 12 डिसेंबर 2026

अपेक्षित रक्कम: ₹1,000
प्रत्यक्ष जमा: ₹1,000

एकूण जमा: ₹41,000
उर्वरित परतफेड: ₹19,000

व्यवहार क्रमांक: TXN-00125
स्थिती: SUCCESS
```

Partial:

``` text
🟡 अंशतः पेमेंट प्राप्त

ग्राहक: राहुल पाटील
दिनांक: 12 डिसेंबर 2026

अपेक्षित: ₹1,000
जमा: ₹500
आजची बाकी: ₹500

एकूण जमा: ₹10,500
उर्वरित परतफेड: ₹49,500

स्थिती: PARTIAL
```

Rejected:

``` text
❌ पेमेंट नोंदवले नाही

ग्राहक: राहुल पाटील
दिनांक: 12/12/2026

कारण: Duplicate Payment

नवीन व्यवहार सेव्ह केलेला नाही.
```

Only send success notifications after database commit. Use actual
committed database values. Send one separate confirmation for every
successful customer and a final batch summary.

## 18. Error detection and safe processing

Error codes: - CUSTOMER_NOT_FOUND - AMBIGUOUS_CUSTOMER -
LOAN_NOT_FOUND - MULTIPLE_ACTIVE_LOANS - LOAN_ALREADY_CLOSED -
DUPLICATE_PAYMENT - INVALID_DATE - INVALID_AMOUNT -
PAYMENT_DATE_OUT_OF_RANGE - SCHEDULE_NOT_FOUND - OVERPAYMENT_WARNING -
BALANCE_MISMATCH - DATABASE_ERROR - UNAUTHORIZED_SENDER -
INVALID_BATCH - INCOMPLETE_BATCH

Every error report must include, where available: - Customer and Loan
ID. - Date and submitted amount. - Error code. - Marathi explanation. -
Processed/not processed status. - Corrective action.

If calculation mismatch occurs, stop the affected transaction. Do not
silently correct values. Use database transactions and rollback on
failure. Do not report success until commit is confirmed.

## 19. Web application pages

Create: 1. Dashboard. 2. Customers. 3. Customer Profile and Loan
History. 4. Individual Notebook-Style Ledger. 5. Loans and Loan Plans.
6. Daily Collections. 7. Calendar. 8. Reports and PDF. 9. Telegram
Control and Batch History. 10. User Management. 11. Audit Logs. 12.
Settings.

### Dashboard statistics

-   Total customers.
-   Active loans.
-   Principal disbursed.
-   Contractual repayment amount.
-   Actual collection received.
-   Remaining contractual repayment.
-   Today's expected collection.
-   Today's actual collection.
-   Missed and partial payments.
-   Pending Telegram entries.
-   Duplicate alerts.
-   Processing errors.
-   Completed and preclosed loans.

Provide daily/monthly trends and filters for customer, loan, date,
month, year and custom range.

### Customer ledger

Header: - Name, mobile, Customer ID, Loan ID. - Loan start date. -
Principal. - Daily installment. - Duration. - Total repayment. - Total
received. - Remaining contractual repayment. - Status.

Columns: 1. Serial number. 2. Customer name. 3. Date. 4. Principal
amount entry. 5. Expected daily repayment. 6. Actual received. 7.
Collection day. 8. Cumulative received. 9. Remaining balance. 10.
Status. 11. Remarks.

Preserve notebook-style printable A4 layout. Support mobile-friendly
horizontal scrolling or compact layout.

## 20. Calendar and search

Provide: - Global customer/loan search. - Date picker. - Month and year
filters. - Custom date range. - Customer-wise historical month view. -
Daily all-customer collection view.

Calendar colors: - Green: Paid. - Yellow: Partial. - Red: Missed. -
Grey: Pending. - Blue: Closure/loan event.

Use actual transaction status, not expected values, to determine
indicators.

## 21. PDF and CSV reports

Individual customer PDF: - Customer details. - Loan details. - Complete
ledger. - Expected and actual collections. - Missed/partial payments. -
Total received and remaining contractual repayment. - Closure and
renewal history.

Business reports: - Daily and monthly collections. - Customer-wise
collections. - Active/completed loans. - Missed collections. -
Outstanding repayment. - Principal disbursement. - Preclosure and
renewal.

PDF: - A4. - App/company logo and name. - Report date and selected
period. - Page numbers. - INR formatting. - Marathi-capable font if
Marathi text is rendered. - Proper totals and print layout.

Provide CSV export with appropriate authorization.

## 22. Authentication and roles

ADMIN: - Full access. - Manage customers, loans, plans and users. -
Confirm batches. - Approve additional payments and adjustments. -
Preclose/renew loans. - Access reports and audit logs. - Configure
Telegram.

STAFF: - View customers and ledgers. - Enter permitted collections. -
Submit Telegram batches if authorized. - Mark missed entries if
permitted. - No unrestricted financial override or admin configuration.

GUEST: - Read-only access to explicitly authorized data. - No financial
writes or restricted exports.

Enforce permissions server-side and through RLS. No user can change
their own role. Provide secure first-admin bootstrap; never hardcode
credentials.

## 23. Database schema and SQL deliverables

Create normalized PostgreSQL tables: - profiles - customers -
loan_plans - loans - collection_schedules - payment_transactions -
payment_reversals - loan_closures - loan_renewals -
financial_adjustments - collection_batches - collection_batch_entries -
telegram_authorized_groups - telegram_authorized_users -
telegram_processed_messages - telegram_notification_logs - audit_logs -
application_settings

Include UUID keys, foreign keys, indexes, constraints, timestamps,
created-by fields and RLS.

Use safe deletion restrictions and immutable financial history.

Provide: - `supabase/migrations/001_initial_schema.sql` -
`002_indexes.sql` - `003_functions.sql` - `004_rls_policies.sql` -
`005_triggers.sql` - `006_seed_loan_plans.sql` - `supabase/setup.sql` -
`supabase/seed.sql`

Include exact SQL Editor execution instructions. Scripts must be ordered
and reproducible. Avoid destructive production setup commands.

## 24. Environment and repository

Create `.env.example`:

``` env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=
TELEGRAM_BOT_USERNAME=
TELEGRAM_GROUP_ID=

NEXT_PUBLIC_APP_URL=
APP_NAME=
APP_TIMEZONE=Asia/Kolkata
DEFAULT_CURRENCY=INR

ADMIN_BOOTSTRAP_EMAIL=
```

Keep service-role key and Telegram bot token server-side only.

Create `.gitignore` excluding: - `.env*` except `.env.example`. -
`node_modules/`. - `.next/`, `out/`, `dist/`, `build/`. - Logs, coverage
and temporary files. - Local database dumps and backups. - Generated
local reports. - IDE and OS files.

Keep README, SQL migrations and docs in Git.

Recommended structure:

``` text
app/
  dashboard/
  customers/
  loans/
  collections/
  calendar/
  reports/
  users/
  settings/
  api/telegram/
  api/payments/
  api/reports/
components/
lib/
  supabase/
  calculations/
  validation/
  telegram/
  reports/
  permissions/
types/
supabase/
  migrations/
  setup.sql
  seed.sql
tests/
docs/
public/
.env.example
.gitignore
README.md
package.json
```

## 25. README and documentation

Create detailed README.md covering: - Overview and features. -
Architecture and project structure. - Node.js prerequisites. - Local
setup and commands. - Supabase project setup. - SQL execution order. -
Authentication and first admin. - Telegram BotFather setup. - Group ID
and authorized members setup. - Bot privacy settings. - Webhook
registration and secret. - Environment variables. - Vercel deployment. -
Loan plan management. - Daily collection workflow. - Partial payments. -
Missed payments. - Renewal and preclosure. - Duplicate handling. -
PDF/CSV reports. - Backups and restoration. - Troubleshooting.

Also create: - `docs/ARCHITECTURE.md` - `docs/TELEGRAM_SETUP.md` -
`docs/FINANCIAL_RULES.md` - `docs/DEPLOYMENT.md`

## 26. Mandatory automated tests

Test at minimum:

1.  ₹40,000 × plan: ₹1,000 × 60 = ₹60,000.
2.  ₹30,000 × plan: ₹900 × 50 = ₹45,000.
3.  ₹20,000 × plan: ₹500 × 60 = ₹30,000.
4.  ₹500 partial payment against ₹1,000 expected.
5.  Missed payment does not reduce balance.
6.  Duplicate payment is blocked.
7.  Authorized additional same-day payment.
8.  Ambiguous customer name is held.
9.  Multiple active loans are held.
10. Missing Telegram entries remain Pending.
11. Preclosure cancels future schedules but preserves history.
12. New loan is blocked until old loan is fully closed.
13. Old loan remains accessible after renewal.
14. Duplicate webhook is idempotent.
15. Unauthorized Telegram sender is rejected.
16. Financial override creates audit record.
17. Database failure rolls back transaction.
18. Historical payment updates correct loan.
19. Batch preview creates no payment transactions.
20. Invalid lines do not corrupt valid entries.
21. Notifications are sent only after commit.
22. Guest cannot modify financial data.

## 27. Implementation sequence

1.  Architecture and database.
2.  Financial calculation engine and tests.
3.  Customer management.
4.  Loan plans and loan creation.
5.  Daily schedule generation.
6.  Payment posting, reversal and duplicate detection.
7.  Partial payments.
8.  Closure, preclosure and renewal.
9.  Customer ledger.
10. Dashboard and calendar.
11. Telegram security and webhook.
12. Telegram parser, preview and confirmation.
13. Reconciliation and missing customer detection.
14. Marathi notifications.
15. PDF/CSV reports.
16. Authentication and RLS.
17. Audit logs.
18. Full integration tests.
19. Documentation.
20. Vercel build and deployment verification.

## 28. Final acceptance criteria

Deliver a fully working application, not a UI mockup.

-   No fake financial data in production.
-   No frontend-only financial calculations.
-   No customer merging.
-   No deletion of financial history.
-   No ambiguous payment processing.
-   No duplicate Telegram processing.
-   No new loan before old loan closure.
-   No automatic missed status for absent Telegram lines.
-   No success notification before database commit.
-   All errors reported clearly in Marathi.
-   Every financial change auditable.

Run TypeScript checks, ESLint, automated tests and production build. Fix
all errors. Verify RLS and server-side authorization. Verify
Telegram-to-Supabase-to-WebApp workflow.

Do not claim deployment succeeded unless actually deployed and verified.

**Primary objective:** Build a reliable, auditable digital replacement
for handwritten microfinance loan and daily collection registers, with
independent customer accounts, exact daily financial tracking, safe
Telegram group operations and complete historical preservation.
