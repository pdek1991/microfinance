import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { apiErrorResponse } from "@/lib/api/response";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuthenticatedActor();
    const { id } = await context.params;
    const admin = createAdminClient();

    const { data: loan, error } = await admin
      .from("loans")
      .select("*, customers(*)")
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error(`DATABASE_ERROR: ${error.message}`);
    if (!loan) throw new Error("LOAN_NOT_FOUND: Loan not found");

    const [schedulesRes, txnsRes, reversalsRes, closuresRes, adjustmentsRes, renewalsRes] =
      await Promise.all([
        admin
          .from("collection_schedules")
          .select("*")
          .eq("loan_id", id)
          .order("day_number", { ascending: true }),
        admin
          .from("payment_transactions")
          .select("*")
          .eq("loan_id", id)
          .order("payment_date", { ascending: true })
          .order("created_at", { ascending: true }),
        admin
          .from("payment_reversals")
          .select("*")
          .eq("loan_id", id)
          .order("created_at", { ascending: false }),
        admin.from("loan_closures").select("*").eq("loan_id", id),
        admin
          .from("financial_adjustments")
          .select("*")
          .eq("loan_id", id)
          .order("created_at", { ascending: false }),
        admin
          .from("loan_renewals")
          .select("*")
          .or(`old_loan_id.eq.${id},new_loan_id.eq.${id}`),
      ]);

    return NextResponse.json({
      loan,
      schedules: schedulesRes.data ?? [],
      transactions: txnsRes.data ?? [],
      reversals: reversalsRes.data ?? [],
      closures: closuresRes.data ?? [],
      adjustments: adjustmentsRes.data ?? [],
      renewals: renewalsRes.data ?? [],
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
