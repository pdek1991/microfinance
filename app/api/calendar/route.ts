import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { syncTenureCompletions } from "@/lib/collections/backfill";

export async function GET(request: NextRequest) {
  try {
    await requireAuthenticatedActor();
    const admin = createAdminClient();
    const { searchParams } = new URL(request.url);
    const today = getTodayIST();
    const year = searchParams.get("year") || today.slice(0, 4);
    const month = searchParams.get("month") || today.slice(5, 7);
    const from = searchParams.get("from") || `${year}-${month}-01`;
    const lastDay = new Date(Number(year), Number(month), 0).getDate();
    const to = searchParams.get("to") || `${year}-${month}-${String(lastDay).padStart(2, "0")}`;
    const customerId = searchParams.get("customerId");
    const loanId = searchParams.get("loanId");

    await syncTenureCompletions(admin, today, null);

    const schedules = await fetchAllRows(() => {
      let schedQuery = admin
        .from("collection_schedules")
        .select(
          "id, loan_id, customer_id, day_number, scheduled_date, expected_amount, actual_received_amount, status, loans(loan_code, term_number, status), customers(customer_code, full_name)"
        )
        .gte("scheduled_date", from)
        .lte("scheduled_date", to)
        .order("scheduled_date", { ascending: true })
        .order("id", { ascending: true });

      if (customerId) schedQuery = schedQuery.eq("customer_id", customerId);
      if (loanId) schedQuery = schedQuery.eq("loan_id", loanId);
      return schedQuery;
    });

    let closureQuery = admin
      .from("loan_closures")
      .select(
        "id, loan_id, customer_id, closure_type, closure_date, settlement_amount_received, adjustment_amount, loans(loan_code, principal_amount, total_actual_received, remaining_contractual_repayment), customers(customer_code, full_name)"
      )
      .gte("closure_date", from)
      .lte("closure_date", to);
    if (customerId) closureQuery = closureQuery.eq("customer_id", customerId);
    if (loanId) closureQuery = closureQuery.eq("loan_id", loanId);

    let closedLoansQuery = admin
      .from("loans")
      .select(
        "id, loan_code, customer_id, status, closed_date, principal_amount, total_contractual_repayment, total_actual_received, remaining_contractual_repayment, customers(customer_code, full_name)"
      )
      .in("status", ["COMPLETED", "PRECLOSED"])
      .gte("closed_date", from)
      .lte("closed_date", to);
    if (customerId) closedLoansQuery = closedLoansQuery.eq("customer_id", customerId);
    if (loanId) closedLoansQuery = closedLoansQuery.eq("id", loanId);

    const [{ data: explicitClosures }, { data: closedLoans }, { data: approvals }] = await Promise.all([
      closureQuery,
      closedLoansQuery,
      admin
        .from("daily_collection_approvals")
        .select("collection_date, status, received_count, not_received_count, total_collected")
        .gte("collection_date", from)
        .lte("collection_date", to),
    ]);

    // Merge explicit loan_closures and auto-completed loans (deduped by loan_id)
    const closureByLoanId = new Map<string, Record<string, unknown>>();
    for (const c of explicitClosures ?? []) {
      closureByLoanId.set(c.loan_id, c);
    }
    for (const l of closedLoans ?? []) {
      if (!closureByLoanId.has(l.id) && l.closed_date) {
        closureByLoanId.set(l.id, {
          id: `auto-${l.id}`,
          loan_id: l.id,
          customer_id: l.customer_id,
          closure_type:
            l.status === "PRECLOSED"
              ? "PRECLOSURE"
              : Number(l.remaining_contractual_repayment) === 0
              ? "FULL_COMPLETION"
              : "TENURE_COMPLETED",
          closure_date: l.closed_date,
          loans: {
            loan_code: l.loan_code,
            principal_amount: l.principal_amount,
            total_actual_received: l.total_actual_received,
            remaining_contractual_repayment: l.remaining_contractual_repayment,
          },
          customers: l.customers,
        });
      }
    }

    return NextResponse.json({
      from,
      to,
      schedules,
      closures: Array.from(closureByLoanId.values()),
      approvals: approvals ?? [],
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
