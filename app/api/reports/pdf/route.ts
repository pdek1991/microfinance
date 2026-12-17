import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  generateBusinessReportPdf,
  generateCustomerLedgerPdf,
} from "@/lib/reports/pdf-generator";
import { formatINR } from "@/lib/calculations/money";
import { formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";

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
    const scope = searchParams.get("scope") || (searchParams.get("loanId") ? "user" : "all");
    const loanId = searchParams.get("loanId");
    const customerId = searchParams.get("customerId");
    const from = searchParams.get("from") || getTodayIST().slice(0, 7) + "-01";
    const to = searchParams.get("to") || getTodayIST();
    const lang = searchParams.get("lang") === "en" ? "en" : "mr";

    const admin = createAdminClient();
    const companyName = getCompanyName(lang);

    // Particular User Ledger PDF across selected dates (or full loan if no date restriction)
    if (type === "customer_ledger" || (scope === "user" && loanId)) {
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

      let schedQuery = admin
        .from("collection_schedules")
        .select("*")
        .eq("loan_id", targetLoanId)
        .order("day_number", { ascending: true });

      if (searchParams.get("from")) schedQuery = schedQuery.gte("scheduled_date", from);
      if (searchParams.get("to")) schedQuery = schedQuery.lte("scheduled_date", to);

      const [{ data: schedules }, { data: closures }] = await Promise.all([
        schedQuery,
        admin.from("loan_closures").select("*").eq("loan_id", targetLoanId),
      ]);

      let cumulative = 0;
      const rows = (schedules ?? []).map((s, idx) => {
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
          settlementAmount: Number(c.settlement_amount_received),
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

      let txnQuery = admin
        .from("payment_transactions")
        .select(
          "txn_code, payment_date, amount, payment_mode, payment_channel, status, customers(customer_code, full_name), loans(loan_code, term_number)"
        )
        .gte("payment_date", from)
        .lte("payment_date", to)
        .eq("status", "COMMITTED")
        .order("payment_date", { ascending: true });

      if (scope === "user" && customerId) txnQuery = txnQuery.eq("customer_id", customerId);
      if (scope === "user" && loanId) txnQuery = txnQuery.eq("loan_id", loanId);

      const { data: txns } = await txnQuery;

      columns =
        lang === "en"
          ? ["Txn ID", "Date", "Customer", "Loan ID", "Mode", "Channel", "Amount"]
          : ["व्यवहार क्र.", "दिनांक", "ग्राहक", "कर्ज क्र.", "प्रकार", "माध्यम", "रक्कम"];

      let total = 0;
      rows = (txns ?? []).map((t) => {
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
          label: lang === "en" ? "Total Actual Collections" : "एकूण प्रत्यक्ष जमा",
          value: formatINR(total),
        },
      ];
    } else if (type === "missed_collections") {
      title = lang === "en" ? "Not Received / Missed Collections Report" : "अप्राप्त हप्ते अहवाल";
      let missedQuery = admin
        .from("collection_schedules")
        .select(
          "scheduled_date, expected_amount, actual_received_amount, status, customers(customer_code, full_name), loans(loan_code)"
        )
        .gte("scheduled_date", from)
        .lte("scheduled_date", to)
        .in("status", ["MISSED", "PARTIALLY_PAID"])
        .order("scheduled_date", { ascending: false });

      if (scope === "user" && customerId) missedQuery = missedQuery.eq("customer_id", customerId);
      if (scope === "user" && loanId) missedQuery = missedQuery.eq("loan_id", loanId);

      const { data: missed } = await missedQuery;

      columns =
        lang === "en"
          ? ["Date", "Customer", "Loan ID", "Expected", "Received", "Status"]
          : ["दिनांक", "ग्राहक", "कर्ज क्र.", "अपेक्षित", "जमा", "स्थिती"];

      rows = (missed ?? []).map((m) => {
        const cust = Array.isArray(m.customers) ? m.customers[0] : m.customers;
        const loan = Array.isArray(m.loans) ? m.loans[0] : m.loans;
        return [
          formatDateDDMMYYYY(m.scheduled_date),
          `${cust?.full_name ?? "-"} (${cust?.customer_code ?? "-"})`,
          loan?.loan_code ?? "-",
          formatINR(Number(m.expected_amount)),
          formatINR(Number(m.actual_received_amount)),
          m.status === "MISSED" ? "NOT RECEIVED" : m.status,
        ];
      });
    } else if (type === "preclosure_renewal") {
      title = lang === "en" ? "Loan Closures Report" : "कर्ज समाप्ती अहवाल";
      let closureQuery = admin
        .from("loan_closures")
        .select(
          "closure_code, closure_type, closure_date, settlement_amount_received, adjustment_amount, customers(full_name), loans(loan_code)"
        )
        .gte("closure_date", from)
        .lte("closure_date", to)
        .order("closure_date", { ascending: false });

      if (scope === "user" && customerId) closureQuery = closureQuery.eq("customer_id", customerId);
      if (scope === "user" && loanId) closureQuery = closureQuery.eq("loan_id", loanId);

      const { data: closures } = await closureQuery;

      columns =
        lang === "en"
          ? ["Closure ID", "Type", "Date", "Customer", "Loan ID", "Settled", "Adjustment"]
          : ["समाप्ती क्र.", "प्रकार", "दिनांक", "ग्राहक", "कर्ज क्र.", "तडजोड जमा", "सवलत"];

      rows = (closures ?? []).map((c) => {
        const cust = Array.isArray(c.customers) ? c.customers[0] : c.customers;
        const loan = Array.isArray(c.loans) ? c.loans[0] : c.loans;
        return [
          c.closure_code,
          c.closure_type,
          formatDateDDMMYYYY(c.closure_date),
          cust?.full_name ?? "-",
          loan?.loan_code ?? "-",
          formatINR(Number(c.settlement_amount_received)),
          formatINR(Number(c.adjustment_amount)),
        ];
      });
    } else {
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

      let loansQuery = admin
        .from("loans")
        .select(
          "loan_code, term_number, start_date, expected_end_date, principal_amount, total_contractual_repayment, total_actual_received, remaining_contractual_repayment, status, customers(customer_code, full_name)"
        )
        .gte("start_date", from)
        .lte("start_date", to)
        .order("start_date", { ascending: false });

      if (scope === "user" && customerId) loansQuery = loansQuery.eq("customer_id", customerId);
      if (scope === "user" && loanId) loansQuery = loansQuery.eq("id", loanId);

      const { data: loans } = await loansQuery;

      columns =
        lang === "en"
          ? ["Loan ID", "Customer", "Start", "End", "Disbursed", "Receivable", "Received", "Pending", "Status"]
          : ["कर्ज क्र.", "ग्राहक", "सुरुवात", "समाप्ती", "मुद्दल", "येणे", "जमा", "बाकी", "स्थिती"];

      let totalPrincipal = 0;
      let totalReceivable = 0;
      let totalReceived = 0;
      let totalRemaining = 0;
      rows = (loans ?? []).map((l) => {
        const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
        totalPrincipal += Number(l.principal_amount);
        totalReceivable += Number(l.total_contractual_repayment);
        totalReceived += Number(l.total_actual_received);
        totalRemaining += Number(l.remaining_contractual_repayment);
        return [
          `${l.loan_code} (T${l.term_number ?? 1})`,
          `${cust?.full_name ?? "-"}`,
          formatDateDDMMYYYY(l.start_date),
          formatDateDDMMYYYY(l.expected_end_date),
          formatINR(Number(l.principal_amount)),
          formatINR(Number(l.total_contractual_repayment)),
          formatINR(Number(l.total_actual_received)),
          formatINR(Number(l.remaining_contractual_repayment)),
          l.status,
        ];
      });

      summaryTotals = [
        { label: lang === "en" ? "Total Disbursed Principal" : "एकूण वितरित मुद्दल", value: formatINR(totalPrincipal) },
        { label: lang === "en" ? "Total Receivable" : "एकूण येणे रक्कम", value: formatINR(totalReceivable) },
        { label: lang === "en" ? "Total Received Till Date" : "एकूण जमा रक्कम", value: formatINR(totalReceived) },
        { label: lang === "en" ? "Total Pending Balance" : "एकूण बाकी रक्कम", value: formatINR(totalRemaining) },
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
