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
    const to = searchParams.get("to") || `${year}-${month}-31`;
    const customerId = searchParams.get("customerId");
    const loanId = searchParams.get("loanId");

    let schedQuery = admin
      .from("collection_schedules")
      .select(
        "id, loan_id, customer_id, day_number, scheduled_date, expected_amount, actual_received_amount, status, loans(loan_code, status), customers(customer_code, full_name)"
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

    const { data: closures } = await closureQuery;

    let startQuery = admin
      .from("loans")
      .select("id, loan_code, customer_id, start_date, principal_amount, customers(customer_code, full_name)")
      .gte("start_date", from)
      .lte("start_date", to);
    if (customerId) startQuery = startQuery.eq("customer_id", customerId);
    if (loanId) startQuery = startQuery.eq("id", loanId);

    const { data: loanStarts } = await startQuery;

    return NextResponse.json({
      from,
      to,
      schedules: schedules ?? [],
      closures: closures ?? [],
      loanStarts: loanStarts ?? [],
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
