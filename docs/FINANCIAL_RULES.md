# Financial & Integrity Rules

1. **Exact Arithmetic**: TypeScript calculations (`lib/calculations/money.ts`) convert INR strings/numbers to integer paise. PostgreSQL stores monetary amounts in `NUMERIC(14,2)`. Floating-point arithmetic is prohibited.
2. **Contractual Repayment Formula**:
   - `Total Contractual Repayment = Daily Installment × Duration`
   - `Remaining Contractual Repayment = Total Contractual Repayment − Valid Committed Payments − Approved Settlement Adjustments`
3. **Separation of Principal & Repayment**: Original Principal (`principal_amount`) is stored separately from Contractual Repayment (`total_contractual_repayment`) and Remaining Contractual Repayment (`remaining_contractual_repayment`).
4. **Plan Snapshot Immutability**: Loan plans copied onto `loans` at origination never mutate when `loan_plans` are later edited or disabled.
5. **One Active Loan Rule**: `idx_one_active_loan_per_customer` prevents creating a second `ACTIVE` loan for any customer until the existing active loan is closed (`COMPLETED`, `PRECLOSED`, or `CANCELLED`).
6. **Expected vs Actual**: Generating `collection_schedules` creates expected dues only; only committed rows in `payment_transactions` reduce balances.
7. **Partial & Missed Payments**:
   - Partial payments reduce remaining contractual repayment strictly by the actual amount received and mark the schedule `PARTIALLY_PAID`.
   - Missed payments do not create transactions, do not reduce balances, and never shift future schedule dates.
   - Missing Telegram entries remain `PENDING` until reviewed by an authorized operator.
8. **Immutable Ledger & Reversals**: Committed payments cannot be edited or deleted. Corrections require an Admin `payment_reversals` record (`reverse_payment_transaction` RPC), which preserves the original row as `REVERSED` and recalculates all balances.
9. **Preclosure & Adjustments**: Early closure requires `settlement_amount + approved_adjustment == remaining_contractual_repayment`. Any discount/waiver requires `ADMIN` approval, a mandatory reason, and a separate `financial_adjustments` row. Future `PENDING` schedules are marked `CANCELLED` without deleting history.
10. **Loan Closure Rules**: A loan closes (`COMPLETED`) automatically when **either** `remaining_contractual_repayment == 0` (Full Recovery) **or** its tenure `expected_end_date` (30/45/60/custom days from `start_date`) finishes, or via Admin early `PRECLOSURE` (`PRECLOSED`). Closed loans cancel future `PENDING` schedules so daily active collection counts adjust immediately while preserving full historical records.
11. **Days × Daily Reconciliation**: For every loan, `daysCompleted × daily_installment` from `start_date` through `todayIST` (or `closed_date` / `expected_end_date`) must match `total_actual_received`. Any discrepancy is highlighted across Dashboard, Loans, Customers, and PDF Reports.
12. **Start-Date Payment Default & First-Run Backfill**: Newly created loans default to marking installments paid from `start_date` till `todayIST` (editable manually if missed). Initial backfill auto-approves past unapproved dates on first run without removing existing approved dates; subsequent daily collections require manual Admin approval.
