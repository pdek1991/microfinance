import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { closeLoanSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = closeLoanSchema.parse(body);

    const admin = createAdminClient();
    const { data: closure, error } = await admin.rpc("close_or_preclose_loan", {
      p_loan_id: parsed.loan_id,
      p_closure_type: parsed.closure_type,
      p_closure_date: parsed.closure_date,
      p_settlement_amount: parsed.settlement_amount,
      p_adjustment_amount: parsed.adjustment_amount,
      p_adjustment_reason: parsed.adjustment_reason ?? null,
      p_payment_mode: parsed.payment_mode,
      p_payment_reference: parsed.payment_reference ?? null,
      p_remarks: parsed.remarks ?? null,
      p_actor_id: actor.userId,
      p_idempotency_key: parsed.idempotency_key ?? null,
    });

    if (error || !closure) {
      throw new Error(error?.message ?? "DATABASE_ERROR: Closure failed");
    }

    return NextResponse.json({ closure }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
