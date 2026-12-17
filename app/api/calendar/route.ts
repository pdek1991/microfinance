import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTodayIST } from "@/lib/calculations/date";
import { apiErrorResponse } from "@/lib/api/response";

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

    let schedQuery = admin
      .from("collection_schedules")
      .select(
        "id, loan_id, customer_id, day_number, scheduled_date, expected_amount, actual_received_amount, status, loans(loan_code, term_number, status), customers(customer_code, full_name)"
      )
      .gte("scheduled_date", from)
      .lte("scheduled_date", to)
      .order("scheduled_date", { ascending: true });

    if (customerId) schedQuery = schedQuery.eq("customer_id", customerId);
    if (loanId) schedQuery = schedQuery.eq("loan_id", loanId);

    const { data: schedules, error: sErr } = await schedQuery;
    if (sErr) throw new Error(`DATABASE_ERROR: ${sErr.message}`);

    let closureQuery = admin
      .from("loan_closures")
      .select("id, loan_id, customer_id, closure_type, closure_date, loans(loan_code), customers(customer_code, full_name)")
      .gte("closure_date", from)
      .lte("closure_date", to);
    if (customerId) closureQuery = closureQuery.eq("customer_id", customerId);
    if (loanId) closureQuery = closureQuery.eq("loan_id", loanId);

    const [{ data: closures }, { data: approvals }] = await Promise.all([
      closureQuery,
      admin
        .from("daily_collection_approvals")
        .select("collection_date, status, received_count, not_received_count, total_collected")
        .gte("collection_date", from)
        .lte("collection_date", to),
    ]);

    return NextResponse.json({
      from,
      to,
      schedules: schedules ?? [],
      closures: closures ?? [],
      approvals: approvals ?? [],
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
