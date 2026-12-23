import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";
import { filterLatestLoansForCalculation } from "@/lib/calculations/user-edit-preview";
import { getTodayIST } from "@/lib/calculations/date";
import { compareByLoanStartDateAsc, extractJoinedCustomer } from "@/lib/calculations/sort";
import type { AllUsersTransactionsPdfInput, UserDailyLedgerSection } from "@/lib/reports/pdf-generator";

export async function buildAllUsersTransactionsReportData(
  admin: SupabaseClient,
  params: {
    fromISO: string;
    toISO: string;
    scope?: "all" | "user";
    customerId?: string | null;
    loanId?: string | null;
    lang?: "mr" | "en";
  }
): Promise<AllUsersTransactionsPdfInput> {
  const todayIST = getTodayIST();
  const lang = params.lang === "en" ? "en" : "mr";
  const isSingleDay = params.fromISO === params.toISO;

  // 1. Fetch loans (all or scoped to customer/loan)
  const loans = await fetchAllRows<{
    id: string;
    loan_code: string;
    customer_id: string;
    term_number: number;
    plan_name_snapshot: string;
    principal_amount: number;
    daily_installment: number;
    duration_days: number;
    total_contractual_repayment: number;
    total_actual_received: number;
    total_approved_adjustments: number;
    remaining_contractual_repayment: number;
    start_date: string;
    expected_end_date: string;
    closed_date: string | null;
    status: string;
    created_at?: string;
    customers:
      | { customer_code: string; full_name: string }
      | Array<{ customer_code: string; full_name: string }>
      | null;
  }>(() => {
    let q = admin
      .from("loans")
      .select("*, customers(customer_code, full_name)")
      .neq("status", "CANCELLED")
      .order("start_date", { ascending: true })
      .order("created_at", { ascending: true });
    if (params.scope === "user") {
      if (params.loanId) q = q.eq("id", params.loanId);
      else if (params.customerId) q = q.eq("customer_id", params.customerId);
    }
    return q;
  });

  loans.sort((a, b) => {
    const custA = extractJoinedCustomer(a.customers);
    const custB = extractJoinedCustomer(b.customers);
    return compareByLoanStartDateAsc(
      {
        start_date: a.start_date,
        created_at: a.created_at,
        loan_code: a.loan_code,
        customer_code: custA?.customer_code,
        full_name: custA?.full_name,
        id: a.id,
      },
      {
        start_date: b.start_date,
        created_at: b.created_at,
        loan_code: b.loan_code,
        customer_code: custB?.customer_code,
        full_name: custB?.full_name,
        id: b.id,
      }
    );
  });

  const loanIds = loans.map((l) => l.id);

  // 2. Fetch schedules, transactions, closures, and approvals for selected range
  const [schedules, transactions, closures, approvalsRes] = await Promise.all([
    loanIds.length > 0
      ? fetchAllRows<{
          id: string;
          loan_id: string;
          day_number: number;
          scheduled_date: string;
          expected_amount: number;
          actual_received_amount: number;
          running_contractual_balance: number;
          status: string;
          notes: string | null;
        }>(() => {
          let q = admin
            .from("collection_schedules")
            .select(
              "id, loan_id, day_number, scheduled_date, expected_amount, actual_received_amount, running_contractual_balance, status, notes"
            )
            .gte("scheduled_date", params.fromISO)
            .lte("scheduled_date", params.toISO)
            .neq("status", "CANCELLED")
            .order("scheduled_date", { ascending: true })
            .order("day_number", { ascending: true });
          if (params.scope === "user" && params.loanId) {
            q = q.eq("loan_id", params.loanId);
          } else if (params.scope === "user" && params.customerId) {
            q = q.eq("customer_id", params.customerId);
          }
          return q;
        })
      : Promise.resolve([]),
    loanIds.length > 0
      ? fetchAllRows<{
          loan_id: string;
          payment_date: string;
          amount: number;
          payment_mode: string;
        }>(() => {
          let q = admin
            .from("payment_transactions")
            .select("loan_id, payment_date, amount, payment_mode")
            .gte("payment_date", params.fromISO)
            .lte("payment_date", params.toISO)
            .eq("status", "COMMITTED")
            .order("payment_date", { ascending: true });
          if (params.scope === "user" && params.loanId) {
            q = q.eq("loan_id", params.loanId);
          } else if (params.scope === "user" && params.customerId) {
            q = q.eq("customer_id", params.customerId);
          }
          return q;
        })
      : Promise.resolve([]),
    fetchAllRows<{
      loan_id: string;
      closure_type: string;
      closure_date: string;
      remarks: string | null;
    }>(() => admin.from("loan_closures").select("loan_id, closure_type, closure_date, remarks")),
    admin
      .from("daily_collection_approvals")
      .select("collection_date, status")
      .gte("collection_date", params.fromISO)
      .lte("collection_date", params.toISO),
  ]);

  const closureMap = new Map(closures.map((c) => [c.loan_id, c]));
  const loanById = new Map(loans.map((l) => [l.id, l]));

  const modeMap = new Map<string, string>();
  for (const txn of transactions) {
    const k = `${txn.loan_id}:${txn.payment_date}`;
    const prev = modeMap.get(k);
    modeMap.set(k, prev && prev !== txn.payment_mode ? `${prev}+${txn.payment_mode}` : txn.payment_mode);
  }

  // Exclude post-closure schedules of closed loans and deduplicate any customer:date overlap
  // (preferring ACTIVE / higher term_number).
  const dedupedSchedByCustDate = new Map<string, (typeof schedules)[number]>();
  for (const s of schedules) {
    const loan = loanById.get(s.loan_id);
    if (!loan) continue;
    if (
      (loan.status === "PRECLOSED" || loan.status === "COMPLETED") &&
      loan.closed_date &&
      s.scheduled_date > loan.closed_date
    ) {
      continue;
    }
    const key = `${loan.customer_id}:${s.scheduled_date}`;
    const prev = dedupedSchedByCustDate.get(key);
    if (!prev) {
      dedupedSchedByCustDate.set(key, s);
      continue;
    }
    const prevLoan = loanById.get(prev.loan_id);
    const curActive = loan.status === "ACTIVE" ? 1 : 0;
    const prevActive = prevLoan?.status === "ACTIVE" ? 1 : 0;
    if (
      curActive > prevActive ||
      (curActive === prevActive && Number(loan.term_number ?? 1) > Number(prevLoan?.term_number ?? 1))
    ) {
      dedupedSchedByCustDate.set(key, s);
    }
  }

  const schedByLoan = new Map<string, typeof schedules>();
  for (const s of dedupedSchedByCustDate.values()) {
    const arr = schedByLoan.get(s.loan_id) ?? [];
    arr.push(s);
    schedByLoan.set(s.loan_id, arr);
  }
  for (const arr of schedByLoan.values()) {
    arr.sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) || a.day_number - b.day_number);
  }

  let paidCount = 0;
  let partialCount = 0;
  let missedCount = 0;
  let pendingCount = 0;
  let completedLoansCount = 0;
  let mismatchCount = 0;
  let totalExpectedPeriod = 0;
  let totalCollectedPeriod = 0;
  let totalPortfolioReceived = 0;
  let totalPortfolioPending = 0;

  const { supersededLoanIds } = filterLatestLoansForCalculation(loans);
  const users: UserDailyLedgerSection[] = [];

  for (const loan of loans) {
    const isSuperseded = supersededLoanIds.has(loan.id);
    const cust = Array.isArray(loan.customers) ? loan.customers[0] : loan.customers;
    const loanScheds = schedByLoan.get(loan.id) ?? [];

    // Skip loans with no rows & no closure in the selected range (keeps PDF clean with zero empty user pages)
    const closedOnDate =
      loan.closed_date && loan.closed_date >= params.fromISO && loan.closed_date <= params.toISO;
    if (params.scope !== "user" && loanScheds.length === 0 && !closedOnDate) {
      continue;
    }

    const recon = calculateLoanReconciliation(loan, todayIST);
    if (!isSuperseded && recon.isMismatch) mismatchCount += 1;

    const closure = closureMap.get(loan.id);
    let closureReason: string | null = null;
    if (loan.status === "PRECLOSED" || closure?.closure_type === "PRECLOSURE") {
      closureReason = lang === "mr" ? "मुदतपूर्व बंद" : "Preclosure";
    } else if (loan.status === "COMPLETED") {
      closureReason =
        Number(loan.remaining_contractual_repayment) === 0
          ? lang === "mr"
            ? "पूर्ण वसुली"
            : "Full Recovery"
          : lang === "mr"
          ? "कालावधी पूर्ण"
          : "Tenure Completed";
    }
    if (
      (loan.status === "COMPLETED" || loan.status === "PRECLOSED") &&
      (closedOnDate || !isSingleDay)
    ) {
      completedLoansCount += 1;
    }

    if (!isSuperseded) {
      totalPortfolioReceived += Number(loan.total_actual_received);
      totalPortfolioPending += loan.status === "ACTIVE" ? Number(loan.remaining_contractual_repayment) : 0;
    }

    let cumulative = 0;
    const dailyRows = loanScheds.map((s) => {
      const exp = Number(s.expected_amount);
      const paid = Number(s.actual_received_amount);
      cumulative += paid;
      totalExpectedPeriod += exp;
      totalCollectedPeriod += paid;

      if (s.status === "PAID") paidCount += 1;
      else if (s.status === "PARTIALLY_PAID") partialCount += 1;
      else if (s.status === "MISSED") missedCount += 1;
      else if (s.status === "PENDING") pendingCount += 1;

      return {
        dateISO: s.scheduled_date,
        dayNumber: s.day_number,
        expectedAmount: exp,
        paidAmount: paid,
        paymentMode: paid > 0 ? modeMap.get(`${loan.id}:${s.scheduled_date}`) || "CASH" : "-",
        cumulativePaid: cumulative,
        remainingBalance: Number(s.running_contractual_balance),
        status: s.status,
        notes: s.notes ?? "",
      };
    });

    users.push({
      customerName: cust?.full_name ?? "-",
      customerCode: cust?.customer_code ?? "-",
      loanCode: loan.loan_code,
      termNumber: loan.term_number ?? 1,
      planName: loan.plan_name_snapshot,
      startDateISO: loan.start_date,
      expectedEndDateISO: loan.expected_end_date,
      closedDateISO: loan.closed_date,
      status: loan.status,
      closureReason,
      principalAmount: Number(loan.principal_amount),
      dailyInstallment: Number(loan.daily_installment),
      durationDays: Number(loan.duration_days),
      totalContractualRepayment: Number(loan.total_contractual_repayment),
      totalActualReceived: Number(loan.total_actual_received),
      remainingContractualRepayment: Number(loan.remaining_contractual_repayment),
      daysCompleted: recon.daysCompleted,
      expectedByDays: recon.expectedByDaysRupees,
      isMismatch: recon.isMismatch,
      dailyRows,
    });
  }

  const approvalRows = approvalsRes.data ?? [];
  const allApproved =
    approvalRows.length > 0 && approvalRows.every((a) => a.status === "APPROVED");
  const anyApproved = approvalRows.some((a) => a.status === "APPROVED");

  return {
    companyName:
      lang === "en"
        ? "Microfinance Daily Collection Ledger"
        : "मायक्रोफायनान्स दैनिक वसुली नोंदवही",
    title: isSingleDay
      ? lang === "en"
        ? "Daily Collection Status & User Transactions Report"
        : "दैनिक वसुली स्थिती व ग्राहकनिहाय व्यवहार अहवाल"
      : lang === "en"
      ? "All Users Per-Day Payment Transactions Report"
      : "सर्व ग्राहक दैनिक व्यवहार तपशील अहवाल",
    fromISO: params.fromISO,
    toISO: params.toISO,
    approvalStatus: allApproved ? "APPROVED" : anyApproved ? "MIXED" : "PENDING",
    totals: {
      totalUsers: users.length,
      paidCount,
      partialCount,
      missedCount,
      pendingCount,
      completedLoansCount,
      mismatchCount,
      totalExpectedPeriod,
      totalCollectedPeriod,
      totalPortfolioReceived,
      totalPortfolioPending,
    },
    users,
    lang,
  };
}
