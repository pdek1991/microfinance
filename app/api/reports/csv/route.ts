import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateCsvContent } from "@/lib/reports/csv-generator";
import { getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";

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

    const admin = createAdminClient();
    let csv = "";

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
      if (!targetLoanId) throw new Error("LOAN_NOT_FOUND: Select a loan or customer");

      const { data: loan } = await admin
        .from("loans")
        .select("*, customers(customer_code, full_name)")
        .eq("id", targetLoanId)
        .single();

      let schedQuery = admin
        .from("collection_schedules")
        .select("*")
        .eq("loan_id", targetLoanId)
        .order("day_number", { ascending: true });
      if (searchParams.get("from")) schedQuery = schedQuery.gte("scheduled_date", from);
      if (searchParams.get("to")) schedQuery = schedQuery.lte("scheduled_date", to);
      const { data: schedules } = await schedQuery;

      const cust = Array.isArray(loan?.customers) ? loan.customers[0] : loan?.customers;
      let cum = 0;
      const rows = (schedules ?? []).map((s, idx) => {
        cum += Number(s.actual_received_amount);
        return [
          idx + 1,
          cust?.full_name ?? "-",
          s.scheduled_date,
          idx === 0 ? loan?.principal_amount : "",
          s.expected_amount,
          s.actual_received_amount,
          s.day_number,
          cum,
          s.running_contractual_balance,
          s.status,
          s.notes ?? "",
        ];
      });
      csv = generateCsvContent(
        [
          "Serial No",
          "Customer Name",
          "Date",
          "Principal Disbursed",
          "Expected Daily",
          "Actual Received",
          "Day",
          "Cumulative Received",
          "Remaining Balance",
          "Status",
          "Remarks",
        ],
        rows
      );
    } else if (type === "daily_collections" || type === "monthly_collections") {
      let q = admin
        .from("payment_transactions")
        .select(
          "txn_code, payment_date, amount, payment_mode, payment_channel, status, customers(customer_code, full_name), loans(loan_code)"
        )
        .gte("payment_date", from)
        .lte("payment_date", to)
        .order("payment_date", { ascending: true });

      if (scope === "user" && customerId) q = q.eq("customer_id", customerId);
      if (scope === "user" && loanId) q = q.eq("loan_id", loanId);

      const { data: txns } = await q;

      csv = generateCsvContent(
        ["Txn Code", "Payment Date", "Customer Code", "Customer Name", "Loan Code", "Amount", "Mode", "Channel", "Status"],
        (txns ?? []).map((t) => {
          const cust = Array.isArray(t.customers) ? t.customers[0] : t.customers;
          const loan = Array.isArray(t.loans) ? t.loans[0] : t.loans;
          return [
            t.txn_code,
            t.payment_date,
            cust?.customer_code ?? "",
            cust?.full_name ?? "",
            loan?.loan_code ?? "",
            t.amount,
            t.payment_mode,
            t.payment_channel,
            t.status,
          ];
        })
      );
    } else {
      let q = admin
        .from("loans")
        .select(
          "loan_code, term_number, start_date, expected_end_date, principal_amount, daily_installment, duration_days, total_contractual_repayment, total_actual_received, remaining_contractual_repayment, status, customers(customer_code, full_name)"
        )
        .gte("start_date", from)
        .lte("start_date", to)
        .order("start_date", { ascending: false });

      if (scope === "user" && customerId) q = q.eq("customer_id", customerId);
      if (scope === "user" && loanId) q = q.eq("id", loanId);

      const { data: loans } = await q;

      csv = generateCsvContent(
        [
          "Loan Code",
          "Term",
          "Customer Code",
          "Customer Name",
          "Start Date",
          "Completion Date",
          "Principal Disbursed",
          "Daily Installment",
          "Duration Days",
          "Total Receivable",
          "Received Till Date",
          "Total Pending",
          "Status",
        ],
        (loans ?? []).map((l) => {
          const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
          return [
            l.loan_code,
            l.term_number ?? 1,
            cust?.customer_code ?? "",
            cust?.full_name ?? "",
            l.start_date,
            l.expected_end_date,
            l.principal_amount,
            l.daily_installment,
            l.duration_days,
            l.total_contractual_repayment,
            l.total_actual_received,
            l.remaining_contractual_repayment,
            l.status,
          ];
        })
      );
    }

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${type}-${from}-to-${to}.csv"`,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
