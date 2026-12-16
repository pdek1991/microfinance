import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateCsvContent } from "@/lib/reports/csv-generator";
import { getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET(request: NextRequest) {
  try {
    // Restricted CSV exports require ADMIN or STAFF
    await requireRole(["ADMIN", "STAFF"]);
    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") || "loans";
    const loanId = searchParams.get("loanId");
    const from = searchParams.get("from") || getTodayIST().slice(0, 7) + "-01";
    const to = searchParams.get("to") || getTodayIST();

    const admin = createAdminClient();
    let csv = "";

    if (type === "customer_ledger" && loanId) {
      const { data: loan } = await admin
        .from("loans")
        .select("*, customers(customer_code, full_name)")
        .eq("id", loanId)
        .single();
      const { data: schedules } = await admin
        .from("collection_schedules")
        .select("*")
        .eq("loan_id", loanId)
        .order("day_number", { ascending: true });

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
          "Principal Entry",
          "Expected Daily Repayment",
          "Actual Received",
          "Collection Day",
          "Cumulative Received",
          "Remaining Balance",
          "Status",
          "Remarks",
        ],
        rows
      );
    } else if (type === "daily_collections" || type === "monthly_collections") {
      const { data: txns } = await admin
        .from("payment_transactions")
        .select("txn_code, payment_date, amount, payment_mode, payment_channel, status, customers(customer_code, full_name), loans(loan_code)")
        .gte("payment_date", from)
        .lte("payment_date", to)
        .order("payment_date", { ascending: true });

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
      const { data: loans } = await admin
        .from("loans")
        .select("loan_code, start_date, principal_amount, daily_installment, duration_days, total_contractual_repayment, total_actual_received, total_approved_adjustments, remaining_contractual_repayment, status, customers(customer_code, full_name)")
        .order("created_at", { ascending: false });

      csv = generateCsvContent(
        [
          "Loan Code",
          "Customer Code",
          "Customer Name",
          "Start Date",
          "Original Principal",
          "Daily Installment",
          "Duration Days",
          "Total Contractual Repayment",
          "Actual Received",
          "Approved Adjustments",
          "Remaining Contractual Repayment",
          "Status",
        ],
        (loans ?? []).map((l) => {
          const cust = Array.isArray(l.customers) ? l.customers[0] : l.customers;
          return [
            l.loan_code,
            cust?.customer_code ?? "",
            cust?.full_name ?? "",
            l.start_date,
            l.principal_amount,
            l.daily_installment,
            l.duration_days,
            l.total_contractual_repayment,
            l.total_actual_received,
            l.total_approved_adjustments,
            l.remaining_contractual_repayment,
            l.status,
          ];
        })
      );
    }

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${type}-${to}.csv"`,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
