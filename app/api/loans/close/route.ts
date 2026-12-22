import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { closeLoanSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import { refreshApprovalTotalsForDate } from "@/lib/collections/backfill";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = closeLoanSchema.parse(body);

    const admin = createAdminClient();
    const { data: loan } = await admin
      .from("loans")
      .select("id, start_date, status")
      .eq("id", parsed.loan_id)
      .maybeSingle();

    if (!loan) {
      throw new Error("LOAN_NOT_FOUND: Loan not found");
    }

    // post_payment_transaction inside close_or_preclose_loan rejects payment_date < start_date
    const effectiveClosureDate =
      parsed.settlement_amount > 0 && parsed.closure_date < loan.start_date
        ? loan.start_date
        : parsed.closure_date;

    const { data: closure, error } = await admin.rpc("close_or_preclose_loan", {
      p_loan_id: parsed.loan_id,
      p_closure_type: parsed.closure_type,
      p_closure_date: effectiveClosureDate,
      p_settlement_amount: parsed.settlement_amount,
      p_adjustment_amount: parsed.adjustment_amount,
      p_adjustment_reason: parsed.adjustment_reason ?? null,
      p_payment_mode: parsed.payment_mode,
      p_payment_reference: parsed.payment_reference ?? null,
      p_remarks:
        parsed.remarks ??
        (parsed.closure_type === "PRECLOSURE" && parsed.adjustment_amount === 0
          ? "Preclosed — Full amount received"
          : null),
      p_actor_id: actor.userId,
      p_idempotency_key: parsed.idempotency_key ?? null,
    });

    if (error || !closure) {
      throw new Error(error?.message ?? "DATABASE_ERROR: Closure failed");
    }

    // Refresh approved totals for closure date if that date was already APPROVED
    const { data: existingApp } = await admin
      .from("daily_collection_approvals")
      .select("id")
      .eq("collection_date", effectiveClosureDate)
      .eq("status", "APPROVED")
      .maybeSingle();
    if (existingApp) {
      await refreshApprovalTotalsForDate(admin, effectiveClosureDate, actor.userId);
    }

    return NextResponse.json({ closure }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
