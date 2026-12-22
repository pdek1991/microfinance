import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { closeLoanSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";
import {
  prepareLoanForPreclosure,
  refreshApprovedTotalsForDates,
} from "@/lib/loans/close-cleanup";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = closeLoanSchema.parse(body);

    const admin = createAdminClient();
    const { data: loan } = await admin
      .from("loans")
      .select("id, start_date, status, remaining_contractual_repayment")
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

    // 1. FIRST reverse any post-closure auto-paid rows (> effectiveClosureDate) & cancel post-closure
    //    schedules so the true remaining balance payable ON effectiveClosureDate is exact!
    const prep = await prepareLoanForPreclosure(
      admin,
      parsed.loan_id,
      effectiveClosureDate,
      actor.userId
    );

    const effectiveSettlementAmount =
      parsed.closure_type === "PRECLOSURE" && parsed.adjustment_amount === 0
        ? prep.freshRemaining
        : parsed.settlement_amount;

    const baseRemarks =
      parsed.remarks ??
      (parsed.closure_type === "PRECLOSURE" && parsed.adjustment_amount === 0
        ? "Preclosed — Full amount received"
        : null);
    const finalRemarks =
      prep.reversedCount > 0
        ? `${baseRemarks ?? "Loan closed"} (Moved ${prep.reversedCount} post-closure payment(s) of ₹${prep.reversedAmount} into closure settlement on ${effectiveClosureDate})`
        : baseRemarks;

    // 2. Close the loan with the exact post-cleanup settlement amount on effectiveClosureDate
    const { data: closure, error } = await admin.rpc("close_or_preclose_loan", {
      p_loan_id: parsed.loan_id,
      p_closure_type: parsed.closure_type,
      p_closure_date: effectiveClosureDate,
      p_settlement_amount: effectiveSettlementAmount,
      p_adjustment_amount: parsed.adjustment_amount,
      p_adjustment_reason: parsed.adjustment_reason ?? null,
      p_payment_mode: parsed.payment_mode,
      p_payment_reference: parsed.payment_reference ?? null,
      p_remarks: finalRemarks,
      p_actor_id: actor.userId,
      p_idempotency_key: parsed.idempotency_key ?? null,
    });

    if (error || !closure) {
      throw new Error(error?.message ?? "DATABASE_ERROR: Closure failed");
    }

    // 3. Refresh approved daily totals for every touched date (closure date + reversed dates)
    await refreshApprovedTotalsForDates(admin, prep.touchedDates, actor.userId);

    return NextResponse.json(
      {
        closure,
        effectiveSettlementAmount,
        reversedPostClosureCount: prep.reversedCount,
        reversedPostClosureAmount: prep.reversedAmount,
      },
      { status: 201 }
    );
  } catch (err) {
    return apiErrorResponse(err);
  }
}
