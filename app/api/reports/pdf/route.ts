import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor, requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  generateBusinessReportPdf,
  generateCustomerLedgerPdf,
} from "@/lib/reports/pdf-generator";
import { formatINR } from "@/lib/calculations/money";
import { formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";

async function getCompanyName(lang: "mr" | "en"): Promise<string> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("application_settings")
    .select("setting_value")
    .eq("setting_key", "company_profile")
    .maybeSingle();
  const val = (data?.setting_value ?? {}) as { name_mr?: string; name_en?: string };
  return lang === "en"
    ? val.name_en || "Microfinance Daily Collection Ledger"
    : val.name_mr || "मायक्रोफायनान्स दैनिक वसुली नोंदवही";
}

export async function GET(request: NextRequest) {
  try {
    const actor = await requireAuthenticatedActor();
    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") || "customer_ledger";
    const loanId = searchParams.get("loanId");
    const from = searchParams.get("from") || getTodayIST().slice(0, 7) + "-01";
    const to = searchParams.get("to") || getTodayIST();
    const lang = searchParams.get("lang") === "en" ? "en" : "mr";

    const admin = createAdminClient();
    const companyName = await getCompanyName(lang);

    if (type === "customer_ledger") {
      if (!loanId) throw new Error("LOAN_NOT_FOUND: loanId query parameter is required");
      const { data: loan } = await admin
        .from("loans")
        .select("*, customers(*)")
        .eq("id", loanId)
        .single();

      if (!loan) throw new Error("LOAN_NOT_FOUND: Loan not found");
      const customer = Array.isArray(loan.customers) ? loan.customers[0] : loan.customers;

      const [{ data: schedules }, { data: closures }] = await Promise.all([
        admin
          .from("collection_schedules")
          .select("*")
          .eq("loan_id", loanId)
          .order("day_number", { ascending: true }),
        admin.from("loan_closures").select("*").eq("loan_id", loanId),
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
        mobileNumber: customer?.mobile_number ?? "-",
        address: customer?.address ?? "-",
        loanCode: loan.loan_code,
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
          "Content-Disposition": `attachment; filename="${loan.loan_code}-ledger.pdf"`,
        },
      });
    }

    // Restricted business reports require ADMIN or STAFF
    if (actor.profile.role === "GUEST") {
      await requireRole(["ADMIN", "STAFF"]);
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

      const { data: txns } = await admin
        .from("payment_transactions")
        .select("txn_code, payment_date, amount, payment_mode, payment_channel, status, customers(customer_code, full_name), loans(loan_code)")
        .gte("payment_date", from)
        .lte("payment_date", to)
        .eq("status", "COMMITTED")
        .order("payment_date", { ascending: true });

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
      title = lang === "en" ? "Missed & Pending Collections Report" : "अप्राप्त / थकित हप्ते अहवाल";
      const { data: missed } = await admin
        .from("collection_schedules")
        .select("scheduled_date, expected_amount, actual_received_amount, status, customers(customer_code, full_name), loans(loan_code)")
        .gte("scheduled_date", from)
        .lte("scheduled_date", to)
        .in("status", ["MISSED", "PARTIALLY_PAID"])
        .order("scheduled_date", { ascending: false });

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
          m.status,
        ];
      });
    } else if (type === "preclosure_renewal") {
      title = lang === "en" ? "Preclosure & Renewal Report" : "मुदतपूर्व बंद व नूतनीकरण अहवाल";
      const { data: closures } = await admin
        .from("loan_closures")
        .select("closure_code, closure_type, closure_date, settlement_amount_received, adjustment_amount, customers(full_name), loans(loan_code)")
        .gte("closure_date", from)
        .lte("closure_date", to)
        .order("closure_date", { ascending: false });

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
      // active_completed_loans / outstanding_repayment / principal_disbursement / customer_wise
      title =
        type === "principal_disbursement"
          ? lang === "en"
            ? "Principal Disbursement Report"
            : "मूळ मुद्दल वाटप अहवाल"
          : type === "outstanding_repayment"
          ? lang === "en"
            ? "Outstanding Contractual Repayment Report"
            : "उर्वरित करारानुसार परतफेड अहवाल"
          : lang === "en"
          ? "Loans & Customer-Wise Summary Report"
          : "कर्ज व ग्राहकनिहाय सारांश अहवाल";

      const { data: loans } = await admin
        .from("loans")
        .select("loan_code, start_date, principal_amount, total_contractual_repayment, total_actual_received, remaining_contractual_repayment, status, customers(customer_code, full_name)")
        .order("created_at", { ascending: false });

      columns =
        lang === "en"
          ? ["Loan ID", "Customer", "Start", "Principal", "Contractual", "Received", "Remaining", "Status"]
          : ["कर्ज क्र.", "ग्राहक", "दिनांक", "मुद्दल", "करार परतफेड", "एकूण जमा", "उर्वरित", "स्थिती"];

      let totalPrincipal = 0;
      let totalReceived = 0;
      let totalRemaining = 0;
      rows = (loans ?? []).map((l) => {
        const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
        totalPrincipal += Number(l.principal_amount);
        totalReceived += Number(l.total_actual_received);
        totalRemaining += Number(l.remaining_contractual_repayment);
        return [
          l.loan_code,
          `${cust?.full_name ?? "-"} (${cust?.customer_code ?? "-"})`,
          formatDateDDMMYYYY(l.start_date),
          formatINR(Number(l.principal_amount)),
          formatINR(Number(l.total_contractual_repayment)),
          formatINR(Number(l.total_actual_received)),
          formatINR(Number(l.remaining_contractual_repayment)),
          l.status,
        ];
      });

      summaryTotals = [
        { label: lang === "en" ? "Total Original Principal" : "एकूण मूळ मुद्दल", value: formatINR(totalPrincipal) },
        { label: lang === "en" ? "Total Actual Received" : "एकूण प्रत्यक्ष जमा", value: formatINR(totalReceived) },
        { label: lang === "en" ? "Total Remaining Contractual Repayment" : "एकूण उर्वरित परतफेड", value: formatINR(totalRemaining) },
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
        "Content-Disposition": `attachment; filename="${type}-${to}.pdf"`,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
