import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/permissions/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { renewLoanSchema } from "@/lib/validation/schemas";
import { apiErrorResponse } from "@/lib/api/response";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireRole(["ADMIN"]);
    const body = await request.json();
    const parsed = renewLoanSchema.parse(body);

    const admin = createAdminClient();
    const { data: renewal, error } = await admin.rpc("renew_loan", {
      p_old_loan_id: parsed.old_loan_id,
      p_new_plan_id: parsed.new_plan_id,
      p_renewal_date: parsed.renewal_date,
      p_settlement_amount: parsed.settlement_amount,
      p_adjustment_amount: parsed.adjustment_amount,
      p_adjustment_reason: parsed.adjustment_reason ?? null,
      p_payment_mode: parsed.payment_mode,
      p_payment_reference: parsed.payment_reference ?? null,
      p_notes: parsed.notes ?? null,
      p_actor_id: actor.userId,
    });

    if (error || !renewal) {
      throw new Error(error?.message ?? "DATABASE_ERROR: Renewal failed");
    }

    return NextResponse.json({ renewal }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
