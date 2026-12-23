import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  generateAllUsersTransactionsPdf,
  generateBusinessReportPdf,
  generateCustomerLedgerPdf,
} from "@/lib/reports/pdf-generator";
import { buildAllUsersTransactionsReportData } from "@/lib/reports/all-users-report";
import { formatINR } from "@/lib/calculations/money";
import { formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { calculateLoanReconciliation } from "@/lib/calculations/reconciliation";
import { filterLatestLoansForCalculation } from "@/lib/calculations/user-edit-preview";
import {
  compareByLoanStartDateAsc,
  extractJoinedCustomer,
  extractJoinedLoan,
} from "@/lib/calculations/sort";

function getCompanyName(lang: "mr" | "en"): string {
  return lang === "en"
    ? "Microfinance Daily Collection Ledger"
    : "मायक्रोफायनान्स दैनिक वसुली नोंदवही";
}

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") || "daily_collections";
    const scope = (searchParams.get("scope") || (searchParams.get("loanId") ? "user" : "all")) as
      | "all"
      | "user";
    const loanId = searchParams.get("loanId");
    const customerId = searchParams.get("customerId");
    const todayIST = getTodayIST();
    const from = searchParams.get("from") || `${todayIST.slice(0, 7)}-01`;
    const to = searchParams.get("to") || todayIST;
    const lang = searchParams.get("lang") === "en" ? "en" : "mr";

    const admin = createAdminClient();
    const companyName = getCompanyName(lang);

    // 1. All-Users (or Selected User) Colorful Daily Transactions Ledger (User Name Heading + Per-Day Payments)
    if (type === "all_users_ledger" || (type === "customer_ledger" && scope === "all")) {
      const reportData = await buildAllUsersTransactionsReportData(admin, {
        fromISO: from,
        toISO: to,
        scope,
        customerId,
        loanId,
        lang,
      });
      reportData.separatePagePerUser = scope === "all" && from !== to;
      const pdfBuffer = await generateAllUsersTransactionsPdf(reportData);
      return new NextResponse(new Uint8Array(pdfBuffer), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="all-users-ledger-${from}-to-${to}.pdf"`,
        },
      });
    }

    // 2. Particular User Ledger PDF
    if (type === "customer_ledger") {
      let targetLoanId = loanId;
      if (!targetLoanId && customerId) {
        const { data: latestLoan } = await admin
          .from("loans")
          .select("id")
          .eq("customer_id", customerId)
          .order("term_number", { ascending: false })
          .limit(1)
          .maybeSingle();
        targetLoanId = latestLoan?.id ?? null;
      }

      if (!targetLoanId) {
        throw new Error("LOAN_NOT_FOUND: Please select a customer / loan.");
      }

      const { data: loan } = await admin
        .from("loans")
        .select("*, customers(*)")
        .eq("id", targetLoanId)
        .single();

      if (!loan) throw new Error("LOAN_NOT_FOUND: Loan not found");
      const customer = Array.isArray(loan.customers) ? loan.customers[0] : loan.customers;

      const schedules = await fetchAllRows(() => {
        let schedQuery = admin
          .from("collection_schedules")
          .select("*")
          .eq("loan_id", targetLoanId!)
          .neq("status", "CANCELLED")
          .order("day_number", { ascending: true });

        if (searchParams.get("from")) schedQuery = schedQuery.gte("scheduled_date", from);
        if (searchParams.get("to")) schedQuery = schedQuery.lte("scheduled_date", to);
        return schedQuery;
      });

      const [{ data: closures }, { data: closureTxns }] = await Promise.all([
        admin.from("loan_closures").select("*").eq("loan_id", targetLoanId),
        admin
          .from("payment_transactions")
          .select("amount")
          .eq("loan_id", targetLoanId)
          .eq("status", "COMMITTED")
          .eq("payment_channel", "CLOSURE"),
      ]);
      const closureTxnTotal = (closureTxns ?? []).reduce((s, t) => s + Number(t.amount ?? 0), 0);

      let cumulative = 0;
      const rows = schedules.map((s, idx) => {
        cumulative += Number(s.actual_received_amount);
        return {
          dayNumber: s.day_number,
          customerName: customer?.full_name ?? "-",
          dateISO: s.scheduled_date,
          principalEntry: idx === 0 ? Number(loan.principal_amount) : null,
          expectedAmount: Number(s.expected_amount),
          actualReceived: Number(s.actual_received_amount),
          cumulativeReceived: cumulative,
          remainingBalance: Number(s.running_contractual_balance),
          status: s.status,
          remarks: s.notes ?? "",
        };
      });

      const pdfBuffer = await generateCustomerLedgerPdf({
        companyName,
        customerCode: customer?.customer_code ?? "-",
        customerName: customer?.full_name ?? "-",
        mobileNumber: customer?.mobile_number || "-",
        address: customer?.address || "-",
        loanCode: `${loan.loan_code} (Term #${loan.term_number ?? 1})`,
        planName: loan.plan_name_snapshot,
        startDateISO: loan.start_date,
        expectedEndDateISO: loan.expected_end_date,
        originalPrincipal: Number(loan.principal_amount),
        dailyInstallment: Number(loan.daily_installment),
        durationDays: Number(loan.duration_days),
        totalContractualRepayment: Number(loan.total_contractual_repayment),
        totalActualReceived: Number(loan.total_actual_received),
        totalApprovedAdjustments: Number(loan.total_approved_adjustments),
        remainingContractualRepayment: Number(loan.remaining_contractual_repayment),
        status: loan.status,
        rows,
        closures: (closures ?? []).map((c) => ({
          closureCode: c.closure_code,
          closureType: c.closure_type,
          closureDateISO: c.closure_date,
          settlementAmount: Math.max(Number(c.settlement_amount_received), closureTxnTotal),
          adjustmentAmount: Number(c.adjustment_amount),
        })),
        lang,
      });

      return new NextResponse(new Uint8Array(pdfBuffer), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${loan.loan_code}-${from}-to-${to}.pdf"`,
        },
      });
    }

    let title = "";
    let columns: string[] = [];
    let rows: string[][] = [];
    let summaryTotals: Array<{ label: string; value: string }> = [];

    if (type === "daily_collections" || type === "monthly_collections") {
      title =
        type === "daily_collections"
          ? lang === "en"
            ? "Daily Collections Report"
            : "दैनिक वसुली अहवाल"
          : lang === "en"
          ? "Monthly Collections Report"
          : "मासिक वसुली अहवाल";

      const txns = await fetchAllRows(() => {
        let txnQuery = admin
          .from("payment_transactions")
          .select(
            "id, txn_code, payment_date, amount, payment_mode, payment_channel, status, customers(customer_code, full_name), loans(loan_code, term_number, start_date, created_at)"
          )
          .gte("payment_date", from)
          .lte("payment_date", to)
          .eq("status", "COMMITTED")
          .order("payment_date", { ascending: true })
          .order("id", { ascending: true });

        if (scope === "user" && loanId) txnQuery = txnQuery.eq("loan_id", loanId);
        else if (scope === "user" && customerId) txnQuery = txnQuery.eq("customer_id", customerId);
        return txnQuery;
      });

      txns.sort((a, b) => {
        const loanA = extractJoinedLoan(a.loans) as { start_date?: string; created_at?: string; loan_code?: string } | null;
        const loanB = extractJoinedLoan(b.loans) as { start_date?: string; created_at?: string; loan_code?: string } | null;
        const custA = extractJoinedCustomer(a.customers) as { customer_code?: string; full_name?: string } | null;
        const custB = extractJoinedCustomer(b.customers) as { customer_code?: string; full_name?: string } | null;
        return (
          compareByLoanStartDateAsc(
            {
              start_date: loanA?.start_date,
              created_at: loanA?.created_at,
              loan_code: loanA?.loan_code,
              customer_code: custA?.customer_code,
              full_name: custA?.full_name,
              id: a.id,
            },
            {
              start_date: loanB?.start_date,
              created_at: loanB?.created_at,
              loan_code: loanB?.loan_code,
              customer_code: custB?.customer_code,
              full_name: custB?.full_name,
              id: b.id,
            }
          ) || String(a.payment_date ?? "").localeCompare(String(b.payment_date ?? ""))
        );
      });

      columns =
        lang === "en"
          ? ["Txn ID", "Date", "Customer", "Loan ID", "Mode", "Channel", "Amount"]
          : ["व्यवहार क्र.", "दिनांक", "ग्राहक", "कर्ज क्र.", "प्रकार", "माध्यम", "रक्कम"];

      let total = 0;
      rows = txns.map((t) => {
        const cust = Array.isArray(t.customers) ? t.customers[0] : t.customers;
        const loan = Array.isArray(t.loans) ? t.loans[0] : t.loans;
        total += Number(t.amount);
        return [
          t.txn_code,
          formatDateDDMMYYYY(t.payment_date),
          `${cust?.full_name ?? "-"} (${cust?.customer_code ?? "-"})`,
          loan?.loan_code ?? "-",
          t.payment_mode,
          t.payment_channel,
          formatINR(Number(t.amount)),
        ];
      });
      summaryTotals = [
        {
          label: lang === "en" ? "Total Transactions" : "एकूण व्यवहार",
          value: String(txns.length),
        },
        {
          label: lang === "en" ? "Total Actual Collections" : "एकूण प्रत्यक्ष जमा",
          value: formatINR(total),
        },
      ];
    } else if (type === "missed_collections") {
      title = lang === "en" ? "Not Received / Missed Collections Report" : "अप्राप्त हप्ते अहवाल";
      const missedRaw = await fetchAllRows(() => {
        let missedQuery = admin
          .from("collection_schedules")
          .select(
            "id, loan_id, customer_id, scheduled_date, expected_amount, actual_received_amount, status, customers(customer_code, full_name), loans(loan_code, status, closed_date, term_number, start_date, created_at)"
          )
          .gte("scheduled_date", from)
          .lte("scheduled_date", to)
          .in("status", ["MISSED", "PARTIALLY_PAID"])
          .order("scheduled_date", { ascending: false })
          .order("id", { ascending: true });

        if (scope === "user" && loanId) missedQuery = missedQuery.eq("loan_id", loanId);
        else if (scope === "user" && customerId) missedQuery = missedQuery.eq("customer_id", customerId);
        return missedQuery;
      });

      // Exclude post-closure schedules of closed loans & deduplicate customer:date overlaps
      const missedMap = new Map<string, (typeof missedRaw)[number]>();
      for (const m of missedRaw) {
        const lObj = (Array.isArray(m.loans) ? m.loans[0] : m.loans) as {
          status?: string;
          closed_date?: string | null;
          term_number?: number;
        } | null;
        if (
          lObj &&
          (lObj.status === "PRECLOSED" || lObj.status === "COMPLETED") &&
          lObj.closed_date &&
          m.scheduled_date > lObj.closed_date
        ) {
          continue;
        }
        const key = `${m.customer_id}:${m.scheduled_date}`;
        const prev = missedMap.get(key);
        if (!prev) {
          missedMap.set(key, m);
          continue;
        }
        const prevLoan = (Array.isArray(prev.loans) ? prev.loans[0] : prev.loans) as {
          status?: string;
          term_number?: number;
        } | null;
        if (
          (lObj?.status === "ACTIVE" && prevLoan?.status !== "ACTIVE") ||
          Number(lObj?.term_number ?? 1) > Number(prevLoan?.term_number ?? 1)
        ) {
          missedMap.set(key, m);
        }
      }
      const missed = Array.from(missedMap.values()).sort((a, b) => {
        const loanA = extractJoinedLoan(a.loans) as { start_date?: string; created_at?: string; loan_code?: string } | null;
        const loanB = extractJoinedLoan(b.loans) as { start_date?: string; created_at?: string; loan_code?: string } | null;
        const custA = extractJoinedCustomer(a.customers) as { customer_code?: string; full_name?: string } | null;
        const custB = extractJoinedCustomer(b.customers) as { customer_code?: string; full_name?: string } | null;
        return (
          compareByLoanStartDateAsc(
            {
              start_date: loanA?.start_date,
              created_at: loanA?.created_at,
              loan_code: loanA?.loan_code,
              customer_code: custA?.customer_code,
              full_name: custA?.full_name,
              id: a.id,
            },
            {
              start_date: loanB?.start_date,
              created_at: loanB?.created_at,
              loan_code: loanB?.loan_code,
              customer_code: custB?.customer_code,
              full_name: custB?.full_name,
              id: b.id,
            }
          ) || String(a.scheduled_date ?? "").localeCompare(String(b.scheduled_date ?? ""))
        );
      });

      columns =
        lang === "en"
          ? ["Date", "Customer", "Loan ID", "Expected", "Received", "Status"]
          : ["दिनांक", "ग्राहक", "कर्ज क्र.", "अपेक्षित", "जमा", "स्थिती"];

      let missedExp = 0;
      let missedRec = 0;
      rows = missed.map((m) => {
        const cust = Array.isArray(m.customers) ? m.customers[0] : m.customers;
        const loan = Array.isArray(m.loans) ? m.loans[0] : m.loans;
        missedExp += Number(m.expected_amount);
        missedRec += Number(m.actual_received_amount);
        return [
          formatDateDDMMYYYY(m.scheduled_date),
          `${cust?.full_name ?? "-"} (${cust?.customer_code ?? "-"})`,
          loan?.loan_code ?? "-",
          formatINR(Number(m.expected_amount)),
          formatINR(Number(m.actual_received_amount)),
          m.status === "MISSED" ? "NOT RECEIVED" : m.status,
        ];
      });
      summaryTotals = [
        { label: lang === "en" ? "Total Records" : "एकूण नोंदी", value: String(missed.length) },
        { label: lang === "en" ? "Total Shortfall" : "एकूण तफावत", value: formatINR(missedExp - missedRec) },
      ];
    } else if (type === "preclosure_renewal") {
      title = lang === "en" ? "Loan Closures & Completions Report" : "कर्ज समाप्ती व पूर्ण कर्ज अहवाल";

      let closureQuery = admin
        .from("loan_closures")
        .select(
          "loan_id, closure_code, closure_type, closure_date, settlement_amount_received, adjustment_amount, customers(customer_code, full_name), loans(loan_code, start_date, created_at)"
        )
        .gte("closure_date", from)
        .lte("closure_date", to)
        .order("closure_date", { ascending: true });

      let closedLoansQ = admin
        .from("loans")
        .select(
          "id, loan_code, start_date, created_at, status, closed_date, total_actual_received, remaining_contractual_repayment, customers(customer_code, full_name)"
        )
        .in("status", ["COMPLETED", "PRECLOSED"])
        .gte("closed_date", from)
        .lte("closed_date", to)
        .order("start_date", { ascending: true });

      if (scope === "user" && loanId) {
        closureQuery = closureQuery.eq("loan_id", loanId);
        closedLoansQ = closedLoansQ.eq("id", loanId);
      } else if (scope === "user" && customerId) {
        closureQuery = closureQuery.eq("customer_id", customerId);
        closedLoansQ = closedLoansQ.eq("customer_id", customerId);
      }

      const [{ data: closures }, { data: closedLoans }] = await Promise.all([
        closureQuery,
        closedLoansQ,
      ]);

      columns =
        lang === "en"
          ? ["Closure ID", "Type", "Date", "Customer", "Loan ID", "Total Paid", "Adjustment"]
          : ["समाप्ती क्र.", "प्रकार", "दिनांक", "ग्राहक", "कर्ज क्र.", "एकूण जमा", "सवलत"];

      // Include reconciled CLOSURE payment_transactions (immutable loan_closures snapshot stays untouched)
      const closureLoanIds = Array.from(
        new Set([
          ...(closures ?? []).map((c) => c.loan_id),
          ...(closedLoans ?? []).map((l) => l.id),
        ])
      );
      const closureTxnSumByLoan = new Map<string, number>();
      if (closureLoanIds.length > 0) {
        const { data: closureTxns } = await admin
          .from("payment_transactions")
          .select("loan_id, amount")
          .in("loan_id", closureLoanIds)
          .eq("status", "COMMITTED")
          .eq("payment_channel", "CLOSURE");
        for (const tx of closureTxns ?? []) {
          closureTxnSumByLoan.set(
            tx.loan_id,
            (closureTxnSumByLoan.get(tx.loan_id) ?? 0) + Number(tx.amount ?? 0)
          );
        }
      }

      const seenLoanIds = new Set<string>();
      const sortableRows: Array<{
        sortKey: {
          start_date?: string | null;
          created_at?: string | null;
          loan_code?: string | null;
          customer_code?: string | null;
          full_name?: string | null;
          id?: string | null;
        };
        cols: string[];
      }> = [];
      for (const c of closures ?? []) {
        seenLoanIds.add(c.loan_id);
        const cust = extractJoinedCustomer(c.customers) as { customer_code?: string; full_name?: string } | null;
        const loan = extractJoinedLoan(c.loans) as { loan_code?: string; start_date?: string; created_at?: string } | null;
        const reconciledSettlement = Math.max(
          Number(c.settlement_amount_received),
          closureTxnSumByLoan.get(c.loan_id) ?? 0
        );
        sortableRows.push({
          sortKey: {
            start_date: loan?.start_date,
            created_at: loan?.created_at,
            loan_code: loan?.loan_code,
            customer_code: cust?.customer_code,
            full_name: cust?.full_name,
            id: c.loan_id,
          },
          cols: [
            c.closure_code,
            c.closure_type,
            formatDateDDMMYYYY(c.closure_date),
            cust?.full_name ?? "-",
            loan?.loan_code ?? "-",
            formatINR(reconciledSettlement),
            formatINR(Number(c.adjustment_amount)),
          ],
        });
      }
      for (const l of closedLoans ?? []) {
        if (seenLoanIds.has(l.id) || !l.closed_date) continue;
        const cust = extractJoinedCustomer(l.customers) as { customer_code?: string; full_name?: string } | null;
        sortableRows.push({
          sortKey: {
            start_date: l.start_date,
            created_at: l.created_at,
            loan_code: l.loan_code,
            customer_code: cust?.customer_code,
            full_name: cust?.full_name,
            id: l.id,
          },
          cols: [
            "AUTO",
            l.status === "PRECLOSED"
              ? "PRECLOSURE"
              : Number(l.remaining_contractual_repayment) === 0
              ? "FULL_RECOVERY"
              : "TENURE_COMPLETED",
            formatDateDDMMYYYY(l.closed_date),
            cust?.full_name ?? "-",
            l.loan_code,
            formatINR(Number(l.total_actual_received)),
            "₹0",
          ],
        });
      }
      sortableRows.sort((a, b) => compareByLoanStartDateAsc(a.sortKey, b.sortKey));
      rows = sortableRows.map((r) => r.cols);
      summaryTotals = [
        { label: lang === "en" ? "Total Closed Loans" : "एकूण बंद कर्जे", value: String(rows.length) },
      ];
    } else {
      // customer_wise, outstanding_repayment, principal_disbursement
      title =
        type === "principal_disbursement"
          ? lang === "en"
            ? "Principal Disbursed Report"
            : "वितरित मुद्दल अहवाल"
          : type === "outstanding_repayment"
          ? lang === "en"
            ? "Pending Balance Report"
            : "बाकी रक्कम अहवाल"
          : lang === "en"
          ? "Loans & Customer-Wise Summary Report"
          : "कर्ज व ग्राहकनिहाय सारांश अहवाल";

      const allMatchingLoans = await fetchAllRows(() => {
        let loansQuery = admin
          .from("loans")
          .select(
            "id, customer_id, loan_code, term_number, start_date, expected_end_date, closed_date, created_at, principal_amount, daily_installment, duration_days, total_contractual_repayment, total_actual_received, total_approved_adjustments, remaining_contractual_repayment, status, customers(customer_code, full_name)"
          )
          .neq("status", "CANCELLED")
          .lte("start_date", to)
          .order("start_date", { ascending: true })
          .order("created_at", { ascending: true });

        if (scope === "user" && loanId) loansQuery = loansQuery.eq("id", loanId);
        else if (scope === "user" && customerId) loansQuery = loansQuery.eq("customer_id", customerId);
        return loansQuery;
      });

      // Latest-loan-only portfolio rule when scope === "all" so totals match Dashboard 1:1
      const { activeCalculationLoans } = filterLatestLoansForCalculation(allMatchingLoans);
      const baseLoans = scope === "all" ? activeCalculationLoans : allMatchingLoans;

      const loans = (
        type === "outstanding_repayment"
          ? baseLoans.filter((l) => Number(l.remaining_contractual_repayment) > 0)
          : [...baseLoans]
      ).sort((a, b) => {
        const custA = extractJoinedCustomer(a.customers) as { customer_code?: string; full_name?: string } | null;
        const custB = extractJoinedCustomer(b.customers) as { customer_code?: string; full_name?: string } | null;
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

      columns =
        lang === "en"
          ? ["Loan ID", "Customer", "Start", "End", "Disbursed", "Receivable", "Received", "Pending", "Status / Match"]
          : ["कर्ज क्र.", "ग्राहक", "सुरुवात", "समाप्ती", "मुद्दल", "येणे", "जमा", "बाकी", "स्थिती / जुळणी"];

      let totalPrincipal = 0;
      let totalReceivable = 0;
      let totalReceived = 0;
      let totalRemaining = 0;
      let mismatchCount = 0;

      rows = loans.map((l) => {
        const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
        const recon = calculateLoanReconciliation(l, todayIST);
        if (recon.isMismatch) mismatchCount += 1;

        totalPrincipal += Number(l.principal_amount);
        totalReceivable += Number(l.total_contractual_repayment);
        totalReceived += Number(l.total_actual_received);
        if (l.status === "ACTIVE") {
          totalRemaining += Number(l.remaining_contractual_repayment);
        }

        const statusLabel = recon.isMismatch
          ? `${l.status} (Diff ${formatINR(recon.differenceRupees)})`
          : l.status;

        return [
          `${l.loan_code} (T${l.term_number ?? 1})`,
          `${cust?.full_name ?? "-"}`,
          formatDateDDMMYYYY(l.start_date),
          formatDateDDMMYYYY(l.expected_end_date),
          formatINR(Number(l.principal_amount)),
          formatINR(Number(l.total_contractual_repayment)),
          formatINR(Number(l.total_actual_received)),
          formatINR(Number(l.remaining_contractual_repayment)),
          statusLabel,
        ];
      });

      summaryTotals = [
        { label: lang === "en" ? "Total Loans Included" : "एकूण समाविष्ट कर्जे", value: String(loans.length) },
        { label: lang === "en" ? "Total Disbursed Principal" : "एकूण वितरित मुद्दल", value: formatINR(totalPrincipal) },
        { label: lang === "en" ? "Total Receivable" : "एकूण येणे रक्कम", value: formatINR(totalReceivable) },
        { label: lang === "en" ? "Total Received Till Date" : "एकूण जमा रक्कम", value: formatINR(totalReceived) },
        { label: lang === "en" ? "Active Pending Balance" : "सक्रिय बाकी रक्कम", value: formatINR(totalRemaining) },
        { label: lang === "en" ? "Reconciliation Mismatches" : "जुळणी फरक कर्जे", value: String(mismatchCount) },
      ];
    }

    const pdfBuffer = await generateBusinessReportPdf({
      companyName,
      title,
      periodLabel: `${formatDateDDMMYYYY(from)} - ${formatDateDDMMYYYY(to)}`,
      columns,
      rows,
      summaryTotals,
    });

    return new NextResponse(new Uint8Array(pdfBuffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${type}-${from}-to-${to}.pdf"`,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
